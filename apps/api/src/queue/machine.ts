import { parseVideoSpec } from '@geovideo/scene-spec';
import type { VideoSpec } from '@geovideo/scene-spec';
import type { TtsRequest, TtsResponse } from '@geovideo/cloud-contract';
import type { Backends, RenderBackend, RenderJob } from '../backends/index.js';
import type { Config, RenderBackendId, RenderMessage } from '../env.js';
import { PermanentError, RetryableError } from '../errors.js';
import type { Render, RenderInfo } from '../models.js';
import { isTerminal } from '../models.js';
import type { Repo } from '../repo.js';
import type { UrlSigner } from '../signing.js';
import { applyQuality, assetRef, collectAssetRefs, resolveAssetUrls } from '../spec-assets.js';

export interface MachineQueue {
  send(message: RenderMessage, options?: { delaySeconds?: number }): Promise<unknown>;
}

export interface MachineDeps {
  repo: Repo;
  bucket: R2Bucket;
  queue: MachineQueue;
  config: Config;
  backends: Backends;
  signer: UrlSigner;
  now: () => number;
  log?: (message: string, extra?: Record<string, unknown>) => void;
}

export type Outcome =
  | 'dropped' // stale / duplicate / unknown / already finished
  | 'continue' // next message was enqueued
  | 'retry' // a step failed, the same step was re-enqueued with a backoff
  | 'finished' // done, failed or cancelled
  | 'failed';

interface Next {
  delaySeconds: number;
}

/** Seconds to wait before retrying a failed step: 5, 10, 20, 40, 80 ... capped at 5 minutes. */
/** A render whose live queue message got lost is restarted after this long without any progress. */
export const REAPER_IDLE_MS = 10 * 60_000;

export const backoffSeconds = (attempt: number): number => Math.min(300, 5 * 2 ** attempt);

const voiceKeyPrefix = (renderId: string) => `renders/${renderId}/voice/`;
export const mp4KeyFor = (renderId: string) => `renders/${renderId}/video.mp4`;
export const srtKeyFor = (renderId: string) => `renders/${renderId}/subtitles.srt`;

/**
 * One transition of the render state machine. The queue holds exactly ONE live message per render
 * (identified by `tick`); each message performs one idempotent step and enqueues the next one:
 *
 *   queued --(voice-over?)--> voiceover --> rendering --(poll, delayed re-enqueue)--> done
 *
 * Polling the render backend is a delayed message (Queues `delaySeconds`), never a busy loop.
 * Errors are caught here (not by Queues' own retry) so the attempt counter and backoff are ours:
 * RetryableError -> same step again after `backoffSeconds`, PermanentError or too many attempts ->
 * state `failed`. The reaper (see `reapStalled`) restarts renders whose message got lost.
 */
export async function processMessage(deps: MachineDeps, msg: RenderMessage): Promise<Outcome> {
  const { repo, config } = deps;
  const render = await repo.getRender(msg.renderId);
  if (!render || isTerminal(render.state) || render.tick !== msg.tick) return 'dropped';
  if (!(await repo.claimTick(render.id, msg.tick))) return 'dropped';
  const nextTick = msg.tick + 1;

  try {
    const next = await step(deps, render);
    if (next === null) return 'finished';
    await deps.queue.send(
      { renderId: render.id, tick: nextTick, attempt: 0 },
      next.delaySeconds > 0 ? { delaySeconds: next.delaySeconds } : undefined,
    );
    return 'continue';
  } catch (error) {
    const permanent = error instanceof PermanentError;
    const attempt = msg.attempt + 1;
    const code =
      error instanceof PermanentError || error instanceof RetryableError
        ? error.code
        : 'internal_error';
    const message = error instanceof Error ? error.message : String(error);
    deps.log?.('step failed', {
      renderId: render.id,
      state: render.state,
      attempt,
      code,
      message,
      permanent,
    });
    if (permanent || attempt >= config.maxAttempts) {
      await repo.markFailed(
        render.id,
        code,
        permanent ? message : `${message} (đã thử ${attempt} lần)`,
      );
      await bestEffortCancel(deps, render);
      return 'failed';
    }
    await deps.queue.send(
      { renderId: render.id, tick: nextTick, attempt },
      { delaySeconds: backoffSeconds(msg.attempt) },
    );
    return 'retry';
  }
}

async function bestEffortCancel(deps: MachineDeps, render: Render): Promise<void> {
  if (!render.backendHandle) return;
  try {
    const backend = deps.backends.render(render.backend as RenderBackendId);
    await backend.cancel?.(render.backendHandle);
  } catch (error) {
    deps.log?.('backend cancel failed', { renderId: render.id, message: String(error) });
  }
}

async function step(deps: MachineDeps, render: Render): Promise<Next | null> {
  const { repo, config, now } = deps;

  if (render.cancelRequested) {
    await bestEffortCancel(deps, render);
    await repo.markCancelled(render.id);
    return null;
  }
  if (now() > render.deadlineAt) {
    // the failure path below also asks the backend to stop
    throw new PermanentError(
      `Render quá hạn (${Math.round(config.renderTimeoutMs / 60_000)} phút).`,
      'timeout',
    );
  }

  const spec = parseStoredSpec(render.spec);

  if (render.state === 'queued' || render.state === 'voiceover') {
    if (render.voiceover && render.voicedSpec === null && needsVoiceover(spec)) {
      await repo.updateProgress(render.id, {
        state: 'voiceover',
        progress: 0.02,
        stage: 'Đang tạo giọng đọc',
      });
      await runVoiceover(deps, render, spec);
      return { delaySeconds: 0 };
    }
    await startRender(deps, render, spec);
    return { delaySeconds: config.pollSeconds };
  }

  // rendering
  return pollRender(deps, render);
}

function parseStoredSpec(raw: unknown): VideoSpec {
  const parsed = parseVideoSpec(raw);
  if (!parsed.success) {
    throw new PermanentError(
      `Spec đã lưu không hợp lệ: ${parsed.errors.map((e) => `${e.path}: ${e.message}`).join('; ')}`,
      'invalid_spec',
    );
  }
  return parsed.data;
}

const needsVoiceover = (spec: VideoSpec): boolean =>
  spec.scenes.some((s) => (s.narration ?? '').trim() !== '');

// ---------------------------------------------------------------------------- voice-over

async function runVoiceover(deps: MachineDeps, render: Render, spec: VideoSpec): Promise<void> {
  const { repo, bucket, backends, config } = deps;
  if (!backends.tts) {
    throw new PermanentError(
      'Chưa cấu hình dịch vụ giọng đọc (TTS_URL, TTS_SECRET). Gửi voiceover:false hoặc xem README.',
      'tts_unavailable',
    );
  }
  const prefix = voiceKeyPrefix(render.id);
  const request: TtsRequest = {
    renderId: render.id,
    spec,
    store: config.ttsStore === 's3' ? { type: 's3', keyPrefix: prefix } : { type: 'inline' },
    ...(render.voiceProvider || render.voice || render.voiceSpeed !== null
      ? {
          voice: {
            ...(render.voiceProvider
              ? { provider: render.voiceProvider as 'piper' | 'fptai' }
              : {}),
            ...(render.voice ? { voice: render.voice } : {}),
            ...(render.voiceSpeed !== null ? { speed: render.voiceSpeed } : {}),
          },
        }
      : {}),
  };
  const response: TtsResponse = await backends.tts.synthesize(request);

  const voiced = parseVideoSpec(response.spec);
  if (!voiced.success) {
    throw new PermanentError(
      `Spec sau khi thêm giọng đọc không hợp lệ: ${voiced.errors.map((e) => `${e.path}: ${e.message}`).join('; ')}`,
      'invalid_voiced_spec',
    );
  }

  // Register every clip as a (generated) asset and point the voiced spec at "asset:<id>".
  const urlByAssetId = new Map<string, string>();
  for (const clip of response.clips) {
    if (!/^[\w.-]+$/.test(clip.fileName)) {
      throw new PermanentError(`Tên file clip không hợp lệ: ${clip.fileName}`, 'invalid_clip');
    }
    const key = clip.key ?? `${prefix}${clip.fileName}`;
    if (!key.startsWith(prefix) || key.includes('..')) {
      throw new PermanentError(`Khoá R2 của clip nằm ngoài ${prefix}: ${key}`, 'invalid_clip');
    }
    let size: number;
    if (clip.key === undefined) {
      if (!clip.dataBase64) {
        throw new PermanentError(`Clip ${clip.fileName} không có dữ liệu.`, 'invalid_clip');
      }
      const bytes = Uint8Array.from(atob(clip.dataBase64), (c) => c.charCodeAt(0));
      size = bytes.byteLength;
      await bucket.put(key, bytes, { httpMetadata: { contentType: clip.contentType } });
    } else {
      const head = await bucket.head(key);
      if (!head) {
        throw new RetryableError(
          `Clip ${key} chưa có trong R2 (TTS Lambda báo đã tải lên). Kiểm tra R2_* của TTS Lambda.`,
          'clip_missing',
        );
      }
      size = head.size;
    }
    const id = `clip-${render.id}-${clip.assetId}`.replace(/[^\w-]/g, '_');
    if (!(await repo.getAsset(id))) {
      await repo.createAsset({
        id,
        projectId: render.projectId,
        kind: 'audio',
        source: 'generated',
        name: clip.fileName,
        r2Key: key,
        contentType: clip.contentType,
        sizeBytes: size,
      });
    }
    urlByAssetId.set(clip.assetId, assetRef(id));
  }
  const voicedSpec: VideoSpec = {
    ...voiced.data,
    assets: voiced.data.assets.map((a) => {
      const ref = urlByAssetId.get(a.id);
      return ref ? { ...a, url: ref } : a;
    }),
  };

  const srtKey = srtKeyFor(render.id);
  await bucket.put(srtKey, response.srt, {
    httpMetadata: { contentType: 'application/x-subrip; charset=utf-8' },
  });
  const info: RenderInfo = {
    changes: response.changes,
    credits: response.credits,
    voice: response.voice,
  };
  await repo.saveVoiceover(render.id, { voicedSpec, srtKey, info });
}

// ---------------------------------------------------------------------------- render

function jobFor(render: Render, spec: VideoSpec): RenderJob {
  return {
    renderId: render.id,
    projectId: render.projectId,
    spec,
    outputKey: mp4KeyFor(render.id),
  };
}

async function startRender(deps: MachineDeps, render: Render, original: VideoSpec): Promise<void> {
  const { repo, backends, signer } = deps;
  const backend = backends.render(render.backend as RenderBackendId);
  const base = render.voicedSpec !== null ? parseStoredSpec(render.voicedSpec) : original;

  // Fresh signed URLs at start time: their expiry counts from now, not from when the render was queued.
  const ids = collectAssetRefs(base);
  const assets = await repo.getAssetsByIds(render.projectId, ids);
  const missing = ids.filter((id) => !assets.has(id));
  if (missing.length > 0) {
    throw new PermanentError(
      `Tài nguyên không còn tồn tại: ${missing.join(', ')}`,
      'missing_asset',
    );
  }
  const spec = applyQuality(await resolveAssetUrls(base, assets, signer), render.quality);

  const job = jobFor(render, spec);
  const started = await backend.start(job);
  await repo.saveBackendHandle(render.id, started.handle, {
    lambdaRenderId: started.lambdaRenderId ?? null,
    lambdaBucket: started.lambdaBucket ?? null,
    mp4Key: job.outputKey,
    voicedSpec: base,
  });
}

async function pollRender(deps: MachineDeps, render: Render): Promise<Next | null> {
  const { repo, bucket, config } = deps;
  if (!render.backendHandle || !render.mp4Key) {
    throw new PermanentError('Render đang chạy nhưng thiếu thông tin backend.', 'missing_handle');
  }
  const backend: RenderBackend = deps.backends.render(render.backend as RenderBackendId);
  const p = await backend.progress(render.backendHandle);

  if (p.error) {
    if (p.error.retryable)
      throw new RetryableError(p.error.message, p.error.code ?? 'render_error');
    throw new PermanentError(p.error.message, p.error.code ?? 'render_failed');
  }
  if (!p.done) {
    await repo.updateProgress(render.id, {
      progress: 0.12 + 0.86 * p.progress,
      ...(p.stage !== undefined ? { stage: p.stage } : {}),
    });
    return { delaySeconds: config.pollSeconds };
  }

  const spec = parseStoredSpec(render.voicedSpec ?? render.spec);
  await backend.finalize?.(render.backendHandle, jobFor(render, spec));
  const head = await bucket.head(render.mp4Key);
  if (!head) {
    throw new RetryableError(
      `Render xong nhưng chưa thấy ${render.mp4Key} trong R2 (kiểm tra R2_BUCKET_NAME / khoá R2 của Lambda).`,
      'output_missing',
    );
  }
  await repo.markDone(render.id, { ...render.info, ...p.info, sizeBytes: head.size });
  return null;
}

// ---------------------------------------------------------------------------- reaper

/**
 * Safety net for lost queue messages (isolate killed between claiming a step and enqueueing the next
 * one): renders not touched for `idleMs` get a fresh tick and a new message. Polling renders touch
 * `updated_at` every poll, so `idleMs` must be several poll intervals long. Returns the restarted ids.
 */
export async function reapStalled(deps: MachineDeps, idleMs: number): Promise<string[]> {
  const stalled = await deps.repo.findStalled(idleMs);
  const restarted: string[] = [];
  for (const r of stalled) {
    const tick = await deps.repo.forceTick(r.id);
    if (tick === null) continue;
    await deps.queue.send({ renderId: r.id, tick, attempt: 0 });
    restarted.push(r.id);
  }
  return restarted;
}
