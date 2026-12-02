import type { RenderView } from './api.js';

/** Render states after which polling stops. */
export const TERMINAL: readonly RenderView['state'][] = ['done', 'failed', 'cancelled'];
export const isTerminalState = (s: RenderView['state']): boolean => TERMINAL.includes(s);

export interface PollOptions {
  fetchRender: () => Promise<RenderView>;
  onUpdate: (render: RenderView) => void;
  /** Called when polling gives up after repeated network errors. */
  onError?: (error: unknown) => void;
  signal?: AbortSignal;
  /** First wait, then it grows by `factor` while nothing changes (ms). */
  startMs?: number;
  maxMs?: number;
  factor?: number;
  /** Consecutive failed requests tolerated before giving up. */
  maxFailures?: number;
  /** Injectable for tests. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export const defaultSleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const id = setTimeout(done, ms);
    function done() {
      signal?.removeEventListener('abort', done);
      clearTimeout(id);
      resolve();
    }
    signal?.addEventListener('abort', done, { once: true });
  });

/**
 * Polls a render until it reaches a final state: waits `startMs`, then 1.5x longer after every poll
 * that shows no change (up to `maxMs`), and starts over whenever the state or progress moved.
 * Network errors are retried with the same growing delay; after `maxFailures` in a row it stops.
 * Returns the last render seen (undefined when aborted before the first answer).
 */
export async function pollRender(options: PollOptions): Promise<RenderView | undefined> {
  const {
    fetchRender,
    onUpdate,
    onError,
    signal,
    startMs = 1000,
    maxMs = 10_000,
    factor = 1.5,
    maxFailures = 6,
    sleep = defaultSleep,
  } = options;
  let delay = startMs;
  let failures = 0;
  let last: RenderView | undefined;
  while (!signal?.aborted) {
    try {
      const render = await fetchRender();
      failures = 0;
      if (signal?.aborted) return last;
      const changed = !last || render.state !== last.state || render.progress !== last.progress;
      last = render;
      onUpdate(render);
      if (isTerminalState(render.state)) return render;
      delay = changed ? startMs : Math.min(maxMs, Math.round(delay * factor));
    } catch (error) {
      failures++;
      if (failures >= maxFailures) {
        onError?.(error);
        return last;
      }
      delay = Math.min(maxMs, Math.round(delay * factor));
    }
    await sleep(delay, signal);
  }
  return last;
}
