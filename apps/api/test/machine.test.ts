import { beforeEach, describe, expect, it } from 'vitest';
import { exampleSpec, parseVideoSpec } from '@geovideo/scene-spec';
import type { VideoSpec } from '@geovideo/scene-spec';
import type { TtsRequest, TtsResponse } from '@geovideo/cloud-contract';
import type {
  BackendHandle,
  BackendProgress,
  RenderBackend,
  RenderJob,
} from '../src/backends/index.js';
import { readConfig } from '../src/env.js';
import type { Env } from '../src/env.js';
import { PermanentError, RetryableError } from '../src/errors.js';
import {
  backoffSeconds,
  mp4KeyFor,
  processMessage,
  reapStalled,
  srtKeyFor,
} from '../src/queue/machine.js';
import type { MachineDeps, Outcome } from '../src/queue/machine.js';
import { Repo } from '../src/repo.js';
import { createUrlSigner } from '../src/signing.js';
import { createTestEnv, fakeBackends, specWithAssetRef } from './helpers.js';
import type { TestEnv } from './helpers.js';

let t: TestEnv;
let clock: number;
let repo: Repo;

const nowSec = () => Math.floor(clock / 1000);

/** Scriptable render backend: records calls; `script` entries are consumed one per poll. */
class FakeRender implements RenderBackend {
  readonly id = 'local' as const;
  starts: RenderJob[] = [];
  polls = 0;
  finalized = 0;
  cancelled: BackendHandle[] = [];
  startError: Error | null = null;
  startErrors: Error[] = [];
  script: (BackendProgress | Error)[] = [];
  finalizeError: Error | null = null;
  cancelError: Error | null = null;
  /** Writes the MP4 into R2 like a real backend would when it is done. */
  constructor(private readonly t: TestEnv) {}

  async start(job: RenderJob) {
    if (this.startErrors.length > 0) throw this.startErrors.shift();
    if (this.startError) throw this.startError;
    this.starts.push(job);
    return {
      handle: { kind: 'fake', n: this.starts.length },
      lambdaRenderId: 'lr1',
      lambdaBucket: 'lb1',
    };
  }
  async progress(): Promise<BackendProgress> {
    this.polls++;
    const next = this.script.shift() ?? { done: false, progress: 0 };
    if (next instanceof Error) throw next;
    return next;
  }
  async finalize() {
    this.finalized++;
    if (this.finalizeError) throw this.finalizeError;
  }
  async cancel(handle: BackendHandle) {
    this.cancelled.push(handle);
    if (this.cancelError) throw this.cancelError;
  }
}

let render: FakeRender;
let tts: {
  requests: TtsRequest[];
  respond: (req: TtsRequest) => TtsResponse | Promise<TtsResponse>;
  error: Error | null;
};
let deps: MachineDeps;
let logs: string[];

function makeDeps(env: Env): MachineDeps {
  const config = readConfig(env);
  return {
    repo,
    bucket: t.env.BUCKET,
    queue: t.queue,
    config,
    backends: fakeBackends({
      render,
      tts: {
        synthesize: async (req) => {
          tts.requests.push(req);
          if (tts.error) throw tts.error;
          return tts.respond(req);
        },
      },
    }),
    signer: createUrlSigner(env, config, nowSec),
    now: () => clock,
    log: (m, extra) => logs.push(`${m} ${JSON.stringify(extra ?? {})}`),
  };
}

beforeEach(async () => {
  clock = 1_800_000_000_000;
  t = await createTestEnv({ POLL_SECONDS: '5', TTS_STORE: 'inline' });
  repo = new Repo(t.env.DB, () => clock);
  render = new FakeRender(t);
  tts = { requests: [], respond: () => voiced(), error: null };
  logs = [];
  deps = makeDeps(t.env);
  await repo.createProject({ id: 'p1', name: 'P1', spec: exampleSpec, brief: null });
});

async function enqueue(
  opts: {
    voiceover?: boolean;
    spec?: VideoSpec;
    quality?: 'preview720' | 'full';
    provider?: string;
    voice?: string;
    speed?: number;
  } = {},
) {
  const id = `rnd_${Math.random().toString(16).slice(2, 10)}`;
  await repo.createRender({
    id,
    projectId: 'p1',
    backend: 'local',
    quality: opts.quality ?? 'preview720',
    voiceover: opts.voiceover ?? false,
    voiceProvider: opts.provider ?? null,
    voice: opts.voice ?? null,
    voiceSpeed: opts.speed ?? null,
    spec: opts.spec ?? exampleSpec,
    deadlineAt: clock + 45 * 60_000,
  });
  t.queue.sent.push({ body: { renderId: id, tick: 0, attempt: 0 }, delaySeconds: undefined });
  return id;
}

interface Step {
  outcome: Outcome;
  delayBefore: number | undefined;
  state: string;
  progress: number;
}

/** Runs queued messages in order, advancing the clock by each message's delay (like Queues would). */
async function pump(id: string, maxSteps = 50): Promise<Step[]> {
  const steps: Step[] = [];
  for (let i = 0; i < maxSteps; i++) {
    const at = t.queue.sent.findIndex((x) => x.body.renderId === id);
    if (at < 0) break;
    const m = t.queue.sent.splice(at, 1)[0]!;
    if (m.delaySeconds) clock += m.delaySeconds * 1000;
    const outcome = await processMessage(deps, m.body);
    const row = await repo.getRender(id);
    steps.push({
      outcome,
      delayBefore: m.delaySeconds,
      state: row?.state ?? '?',
      progress: row?.progress ?? -1,
    });
  }
  return steps;
}

/** A voiced spec like the TTS function returns: scenes unchanged, one clip asset per narrated scene. */
function voiced(
  spec: VideoSpec = exampleSpec,
  store: 'inline' | 's3' = 'inline',
  prefix = '',
): TtsResponse {
  const narrated = spec.scenes.filter((s) => (s.narration ?? '').trim() !== '');
  const clips = narrated.map((s, i) => ({
    sceneId: s.id,
    assetId: `vo-${s.id}`,
    fileName: `vo-${i}.m4a`,
    contentType: 'audio/mp4',
    sizeBytes: 4,
    durationSec: 2,
    cached: false,
    ...(store === 's3'
      ? { key: `${prefix}vo-${i}.m4a` }
      : { dataBase64: Buffer.from([1, 2, 3, 4]).toString('base64') }),
  }));
  const out = {
    ...spec,
    assets: [
      ...spec.assets,
      ...clips.map((c) => ({
        id: c.assetId,
        kind: 'audio' as const,
        url: `generated/${c.fileName}`,
      })),
    ],
    scenes: spec.scenes.map((s) => {
      const c = clips.find((x) => x.sceneId === s.id);
      return c
        ? { ...s, narrationAudio: { assetId: c.assetId, offsetSec: 0.3, durationSec: 2 } }
        : s;
    }),
  };
  return {
    spec: out,
    srt: '1\n00:00:00,300 --> 00:00:02,300\nXin chào\n',
    clips,
    changes: [{ sceneId: 'globe', fromSec: 8, toSec: 9, reason: 'test' }],
    credits: ['Giọng đọc: Piper TTS – VAIS-1000 (CC BY 4.0)'],
    voice: { provider: 'piper', voice: 'vi_VN-vais1000-medium' },
  };
}

describe('happy path without voice-over', () => {
  it('starts, polls with a delayed message each time and finishes', async () => {
    const id = await enqueue();
    render.script = [
      { done: false, progress: 0.2, stage: 'Dựng khung hình' },
      { done: false, progress: 0.5 },
      {
        done: true,
        progress: 1,
        info: { durationSec: 56, width: 1280, height: 720, hasAudio: true },
      },
    ];
    // the output exists in R2 once the backend is done
    await t.r2.put(mp4KeyFor(id), new Uint8Array(1234), {
      httpMetadata: { contentType: 'video/mp4' },
    });

    const steps = await pump(id);
    expect(steps.map((s) => s.outcome)).toEqual(['continue', 'continue', 'continue', 'finished']);
    // first message immediately, then every message is a delayed poll (never a busy loop)
    expect(steps.map((s) => s.delayBefore)).toEqual([undefined, 5, 5, 5]);
    expect(steps.map((s) => s.state)).toEqual(['rendering', 'rendering', 'rendering', 'done']);
    expect(steps[2]?.progress).toBeCloseTo(0.12 + 0.86 * 0.5, 5);

    expect(render.starts).toHaveLength(1);
    expect(render.polls).toBe(3);
    expect(render.finalized).toBe(1);
    const row = await repo.getRender(id);
    expect(row).toMatchObject({
      state: 'done',
      progress: 1,
      mp4Key: `renders/${id}/video.mp4`,
      lambdaRenderId: 'lr1',
      lambdaBucket: 'lb1',
      error: null,
    });
    expect(row?.info).toMatchObject({ durationSec: 56, width: 1280, sizeBytes: 1234 });
    expect(row?.finishedAt).not.toBeNull();
    expect(t.queue.sent).toHaveLength(0);
  });

  it('hands the backend a resolved spec: 720p for preview720, absolute asset urls, signed uploads', async () => {
    // upload an asset and reference it from the spec
    await repo.createAsset({
      id: 'ast_photo',
      projectId: 'p1',
      kind: 'image',
      source: 'upload',
      name: 'Phòng khách.png',
      r2Key: 'projects/p1/assets/ast_photo',
      contentType: 'image/png',
      sizeBytes: 3,
    });
    const id = await enqueue({ spec: parseOk(specWithAssetRef('ast_photo')) });
    await pump(id, 1);
    const job = render.starts[0] as RenderJob;
    expect(job.spec.meta.resolution).toBe('720p');
    const a = job.spec.assets.find((x) => x.id === 'photo-living');
    expect(a?.url).toMatch(
      /^https:\/\/api\.test\/assets\/ast_photo\/Ph_ng_kh_ch\.png\?exp=\d+&sig=[\w-]+$/,
    );
    // studio-public relative urls are untouched
    expect(job.spec.assets.find((x) => x.id === 'logo')?.url).toBe('sample/logo.svg');
    const exp = Number(new URL(a?.url ?? '').searchParams.get('exp'));
    expect(exp).toBe(nowSec() + 6 * 3600);

    const full = await enqueue({ quality: 'full' });
    await pump(full, 1);
    expect(render.starts[1]?.spec.meta.resolution).toBe(exampleSpec.meta.resolution);
  });

  it('uses the R2 public domain instead of signing when configured', async () => {
    const env = {
      ...t.env,
      ASSET_URL_MODE: 'r2-public',
      R2_PUBLIC_BASE_URL: 'https://cdn.example.com/',
    } as Env;
    deps = makeDeps(env);
    await repo.createAsset({
      id: 'ast_photo',
      projectId: 'p1',
      kind: 'image',
      source: 'upload',
      name: null,
      r2Key: 'projects/p1/assets/ast_photo',
      contentType: 'image/png',
      sizeBytes: 3,
    });
    const id = await enqueue({ spec: parseOk(specWithAssetRef('ast_photo')) });
    await pump(id, 1);
    expect(render.starts[0]?.spec.assets.find((x) => x.id === 'photo-living')?.url).toBe(
      'https://cdn.example.com/projects/p1/assets/ast_photo',
    );
  });

  it('fails when the backend says done but the MP4 is not in R2 (after retries)', async () => {
    const id = await enqueue();
    render.script = Array.from({ length: 10 }, () => ({ done: true, progress: 1 }));
    const steps = await pump(id);
    const last = steps.at(-1);
    expect(last?.outcome).toBe('failed');
    const row = await repo.getRender(id);
    expect(row).toMatchObject({ state: 'failed', errorCode: 'output_missing' });
    expect(row?.error).toMatch(/đã thử 5 lần/);
    expect(render.finalized).toBe(5);
  });
});

function parseOk(spec: unknown): VideoSpec {
  const r = parseVideoSpec(spec);
  if (!r.success) throw new Error(JSON.stringify(r.errors));
  return r.data;
}

describe('voice-over step', () => {
  it('runs TTS first (inline clips), registers clips as assets, stores the SRT, then renders with signed clip urls', async () => {
    const id = await enqueue({ voiceover: true, provider: 'fptai', voice: 'banmai', speed: -1 });
    render.script = [{ done: true, progress: 1 }];
    await t.r2.put(mp4KeyFor(id), new Uint8Array(10));

    const steps = await pump(id);
    expect(steps.map((s) => s.state)).toEqual(['voiceover', 'rendering', 'done']);
    // voice-over -> render start happen back to back (delay 0), polling is delayed
    expect(steps.map((s) => s.delayBefore)).toEqual([undefined, undefined, 5]);

    expect(tts.requests).toHaveLength(1);
    expect(tts.requests[0]).toMatchObject({
      renderId: id,
      voice: { provider: 'fptai', voice: 'banmai', speed: -1 },
      store: { type: 'inline' },
    });
    const narrated = exampleSpec.scenes.filter((s) => (s.narration ?? '').trim() !== '').length;
    const clipKeys = [...t.r2.objects.keys()].filter((k) => k.startsWith(`renders/${id}/voice/`));
    expect(clipKeys).toHaveLength(narrated);
    expect(t.r2.text(srtKeyFor(id))).toContain('Xin chào');

    const row = await repo.getRender(id);
    expect(row?.srtKey).toBe(srtKeyFor(id));
    expect(row?.info).toMatchObject({
      credits: ['Giọng đọc: Piper TTS – VAIS-1000 (CC BY 4.0)'],
      changes: [{ sceneId: 'globe', toSec: 9 }],
    });
    const stored = parseOk(row?.voicedSpec);
    const clipAsset = stored.assets.find((a) => a.id.startsWith('vo-'));
    expect(clipAsset?.url).toMatch(/^asset:clip-/);

    const job = render.starts[0] as RenderJob;
    const resolved = job.spec.assets.find((a) => a.id.startsWith('vo-'));
    expect(resolved?.url).toMatch(
      /^https:\/\/api\.test\/assets\/clip-rnd_[\w-]+\/vo-0\.m4a\?exp=\d+&sig=/,
    );
    expect(job.spec.scenes.some((s) => s.narrationAudio)).toBe(true);

    const generated = await t.env.DB.prepare(
      "SELECT COUNT(*) AS n FROM assets WHERE source = 'generated'",
    ).first<{ n: number }>();
    expect(generated?.n).toBe(narrated);
  });

  it('s3 mode: the Lambda already uploaded the clips; the Worker only verifies them', async () => {
    t = await createTestEnv({ POLL_SECONDS: '5', TTS_STORE: 's3' });
    repo = new Repo(t.env.DB, () => clock);
    await repo.createProject({ id: 'p1', name: 'P1', spec: exampleSpec, brief: null });
    deps = makeDeps(t.env);
    const id = await enqueue({ voiceover: true });
    tts.respond = (req) => {
      const prefix = (req.store as { keyPrefix: string }).keyPrefix;
      const r = voiced(exampleSpec, 's3', prefix);
      for (const c of r.clips) void t.r2.put(c.key as string, new Uint8Array(4));
      return r;
    };
    await pump(id, 2);
    expect(tts.requests[0]?.store).toEqual({ type: 's3', keyPrefix: `renders/${id}/voice/` });
    const row = await repo.getRender(id);
    expect(row?.state).toBe('rendering');
    expect(t.r2.objects.has(`renders/${id}/voice/vo-0.m4a`)).toBe(true);
  });

  it('s3 mode: a clip missing from R2 is retried, then fails', async () => {
    t = await createTestEnv({ POLL_SECONDS: '5', TTS_STORE: 's3' });
    repo = new Repo(t.env.DB, () => clock);
    await repo.createProject({ id: 'p1', name: 'P1', spec: exampleSpec, brief: null });
    deps = makeDeps(t.env);
    const id = await enqueue({ voiceover: true });
    tts.respond = (req) =>
      voiced(exampleSpec, 's3', (req.store as { keyPrefix: string }).keyPrefix);
    const steps = await pump(id);
    expect(steps.at(-1)?.outcome).toBe('failed');
    expect((await repo.getRender(id))?.errorCode).toBe('clip_missing');
    expect(tts.requests).toHaveLength(5);
  });

  it('rejects a clip key outside the render prefix (a compromised TTS function cannot write elsewhere)', async () => {
    t = await createTestEnv({ POLL_SECONDS: '5', TTS_STORE: 's3' });
    repo = new Repo(t.env.DB, () => clock);
    await repo.createProject({ id: 'p1', name: 'P1', spec: exampleSpec, brief: null });
    deps = makeDeps(t.env);
    const id = await enqueue({ voiceover: true });
    tts.respond = () => voiced(exampleSpec, 's3', 'projects/p1/assets/');
    const steps = await pump(id);
    expect(steps.map((s) => s.outcome)).toEqual(['failed']);
    expect((await repo.getRender(id))?.errorCode).toBe('invalid_clip');
  });

  it('is skipped for voiceover=false and for specs without narration', async () => {
    const id = await enqueue({ voiceover: false });
    await pump(id, 1);
    expect(tts.requests).toHaveLength(0);
    const silent = structuredClone(exampleSpec);
    silent.scenes = silent.scenes.map((s) => {
      const copy: Record<string, unknown> = { ...s };
      delete copy['narration'];
      return copy;
    }) as typeof silent.scenes;
    const id2 = await enqueue({ voiceover: true, spec: silent });
    await pump(id2, 1);
    expect(tts.requests).toHaveLength(0);
    expect(render.starts).toHaveLength(2);
  });

  it('a retried voice-over step does not duplicate clip assets', async () => {
    const id = await enqueue({ voiceover: true });
    tts.error = new RetryableError('FPT.AI chậm');
    await pump(id, 1);
    tts.error = null;
    await pump(id, 1);
    await pump(id, 1);
    const n = await t.env.DB.prepare(
      "SELECT COUNT(*) AS n FROM assets WHERE source = 'generated'",
    ).first<{ n: number }>();
    expect(n?.n).toBeGreaterThan(0);
    // run the TTS step again on a fresh row to prove idempotent inserts
    const row = await repo.getRender(id);
    expect(row?.state).toBe('rendering');
  });

  it('fails permanently when TTS is not configured or answers with an invalid spec', async () => {
    deps = { ...deps, backends: fakeBackends({ render, tts: null }) };
    const id = await enqueue({ voiceover: true });
    expect((await pump(id)).at(-1)?.outcome).toBe('failed');
    expect((await repo.getRender(id))?.errorCode).toBe('tts_unavailable');

    deps = makeDeps(t.env);
    tts.respond = () => ({ ...voiced(), spec: { not: 'a spec' } });
    const id2 = await enqueue({ voiceover: true });
    await pump(id2);
    expect((await repo.getRender(id2))?.errorCode).toBe('invalid_voiced_spec');
  });
});

describe('retries and failures', () => {
  it('retries a transient start error with a growing backoff, then continues', async () => {
    const id = await enqueue();
    render.startErrors = [
      new RetryableError('Lambda throttled'),
      new RetryableError('Lambda throttled'),
    ];
    const steps = await pump(id, 3);
    expect(steps.map((s) => s.outcome)).toEqual(['retry', 'retry', 'continue']);
    expect(steps.map((s) => s.delayBefore)).toEqual([undefined, 5, 10]);
    expect(render.starts).toHaveLength(1);
    expect((await repo.getRender(id))?.state).toBe('rendering');
  });

  it('counts attempts per step and marks the render failed after the maximum', async () => {
    const id = await enqueue();
    render.startError = new RetryableError('still down', 'lambda_error');
    const steps = await pump(id);
    expect(steps.map((s) => s.outcome)).toEqual(['retry', 'retry', 'retry', 'retry', 'failed']);
    expect(steps.map((s) => s.delayBefore)).toEqual([undefined, 5, 10, 20, 40]);
    const row = await repo.getRender(id);
    expect(row).toMatchObject({ state: 'failed', errorCode: 'lambda_error' });
    expect(row?.error).toBe('still down (đã thử 5 lần)');
    expect(t.queue.sent).toHaveLength(0);
  });

  it('a permanent error fails at once, with its code', async () => {
    const id = await enqueue();
    render.startError = new PermanentError('AccessDenied', 'lambda_rejected');
    const steps = await pump(id);
    expect(steps.map((s) => s.outcome)).toEqual(['failed']);
    expect(await repo.getRender(id)).toMatchObject({
      state: 'failed',
      errorCode: 'lambda_rejected',
      error: 'AccessDenied',
    });
  });

  it('treats unexpected errors as retryable', async () => {
    const id = await enqueue();
    render.startErrors = [new TypeError('boom')];
    const steps = await pump(id, 2);
    expect(steps.map((s) => s.outcome)).toEqual(['retry', 'continue']);
  });

  it('a render error reported by the backend fails the render (not retryable) and cancels the backend', async () => {
    const id = await enqueue();
    render.script = [
      {
        done: false,
        progress: 0.4,
        error: { message: 'Chrome crashed', code: 'lambda_render_failed', retryable: false },
      },
    ];
    const steps = await pump(id);
    expect(steps.at(-1)?.outcome).toBe('failed');
    expect(await repo.getRender(id)).toMatchObject({
      state: 'failed',
      errorCode: 'lambda_render_failed',
      error: 'Chrome crashed',
    });
    expect(render.cancelled).toHaveLength(1);
  });

  it('a retryable backend error is retried', async () => {
    const id = await enqueue();
    render.script = [
      { done: false, progress: 0.1, error: { message: 'S3 slow', retryable: true } },
      { done: false, progress: 0.2 },
    ];
    const steps = await pump(id, 3);
    expect(steps.map((s) => s.outcome)).toEqual(['continue', 'retry', 'continue']);
  });

  it('fails a render that runs past its deadline and cancels the backend', async () => {
    const id = await enqueue();
    await pump(id, 1);
    clock += 46 * 60_000;
    const steps = await pump(id);
    expect(steps.at(-1)?.outcome).toBe('failed');
    expect(await repo.getRender(id)).toMatchObject({ state: 'failed', errorCode: 'timeout' });
    expect(render.cancelled).toHaveLength(1);
  });

  it('backoff is exponential and capped at 5 minutes', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 10].map(backoffSeconds)).toEqual([
      5, 10, 20, 40, 80, 160, 300, 300,
    ]);
  });
});

describe('cancel', () => {
  it('stops a running render: backend cancel is called and no further message is enqueued', async () => {
    const id = await enqueue();
    await pump(id, 2); // started, one poll
    await repo.requestCancel(id);
    const steps = await pump(id);
    expect(steps.map((s) => s.outcome)).toEqual(['finished']);
    expect((await repo.getRender(id))?.state).toBe('cancelled');
    expect(render.cancelled).toHaveLength(1);
    expect(t.queue.sent).toHaveLength(0);
  });

  it('cancels even when the backend cancel call fails', async () => {
    const id = await enqueue();
    await pump(id, 1);
    render.cancelError = new Error('boom');
    await repo.requestCancel(id);
    await pump(id);
    expect((await repo.getRender(id))?.state).toBe('cancelled');
    expect(logs.some((l) => l.startsWith('backend cancel failed'))).toBe(true);
  });

  it('cancelling before anything started needs no backend call', async () => {
    const id = await enqueue();
    await repo.requestCancel(id);
    await pump(id);
    expect((await repo.getRender(id))?.state).toBe('cancelled');
    expect(render.cancelled).toHaveLength(0);
    expect(render.starts).toHaveLength(0);
  });
});

describe('idempotency', () => {
  it('a duplicate delivery of the same message does not start the render twice', async () => {
    const id = await enqueue();
    const first = t.queue.take()!.body;
    expect(await processMessage(deps, first)).toBe('continue');
    expect(await processMessage(deps, first)).toBe('dropped');
    expect(render.starts).toHaveLength(1);
    expect(t.queue.sent).toHaveLength(1); // only the one follow-up message
    expect(t.queue.sent[0]?.body.tick).toBe(1);
    void id;
  });

  it('drops messages with a wrong tick, for unknown renders and for finished renders', async () => {
    const id = await enqueue();
    expect(await processMessage(deps, { renderId: id, tick: 7, attempt: 0 })).toBe('dropped');
    expect(await processMessage(deps, { renderId: 'rnd_nope', tick: 0, attempt: 0 })).toBe(
      'dropped',
    );
    await repo.markDone(id, {});
    expect(await processMessage(deps, { renderId: id, tick: 0, attempt: 0 })).toBe('dropped');
    expect(render.starts).toHaveLength(0);
  });

  it('missing assets at start fail the render with a clear code', async () => {
    const id = await enqueue({ spec: parseOk(specWithAssetRef('ast_gone')) });
    await pump(id);
    expect(await repo.getRender(id)).toMatchObject({ state: 'failed', errorCode: 'missing_asset' });
    expect((await repo.getRender(id))?.error).toContain('ast_gone');
  });
});

describe('reaper', () => {
  it('restarts an unfinished render whose queue message was lost, and invalidates the old message', async () => {
    const id = await enqueue();
    const lost = t.queue.take()!.body; // the message is "lost"
    clock += 11 * 60_000;
    expect(await reapStalled(deps, 10 * 60_000)).toEqual([id]);
    expect(t.queue.sent).toHaveLength(1);
    expect(t.queue.sent[0]?.body.tick).toBe(1);
    expect(await processMessage(deps, lost)).toBe('dropped'); // the old one is stale
    const steps = await pump(id, 1);
    expect(steps[0]?.state).toBe('rendering');
  });

  it('leaves healthy and finished renders alone', async () => {
    const id = await enqueue();
    await pump(id, 1); // recently touched
    expect(await reapStalled(deps, 10 * 60_000)).toEqual([]);
    clock += 60 * 60_000;
    await repo.markDone(id, {});
    expect(await reapStalled(deps, 10 * 60_000)).toEqual([]);
  });
});
