import { handleRequest } from './app.js';
import { createContext, machineDeps } from './context.js';
import type { Env, RenderMessage } from './env.js';
import { REAPER_IDLE_MS, backoffSeconds, processMessage, reapStalled } from './queue/machine.js';

const log = (message: string, extra?: Record<string, unknown>) =>
  console.log(JSON.stringify({ message, ...extra }));

function isRenderMessage(body: unknown): body is RenderMessage {
  const b = body as Partial<RenderMessage> | null;
  return (
    typeof b === 'object' &&
    b !== null &&
    typeof b.renderId === 'string' &&
    Number.isInteger(b.tick) &&
    Number.isInteger(b.attempt)
  );
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handleRequest(request, env);
  },

  /** Queue consumer: one render step per message (see queue/machine.ts). */
  async queue(batch: MessageBatch<unknown>, env: Env): Promise<void> {
    const deps = machineDeps(createContext(env), log);
    for (const message of batch.messages) {
      if (!isRenderMessage(message.body)) {
        log('dropping malformed queue message', { id: message.id });
        message.ack();
        continue;
      }
      try {
        const outcome = await processMessage(deps, message.body);
        log('step', { renderId: message.body.renderId, tick: message.body.tick, outcome });
        message.ack();
      } catch (error) {
        // Only infrastructure failures reach here (D1 down before the step was claimed): let Queues
        // redeliver. Step errors are handled inside processMessage (backoff / failed state).
        log('infrastructure error, retrying message', { message: String(error) });
        message.retry({ delaySeconds: backoffSeconds(message.attempts) });
      }
    }
  },

  /** Cron: restarts renders whose queue message was lost. */
  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    const restarted = await reapStalled(machineDeps(createContext(env), log), REAPER_IDLE_MS);
    if (restarted.length > 0) log('reaper restarted renders', { renders: restarted });
  },
} satisfies ExportedHandler<Env>;
