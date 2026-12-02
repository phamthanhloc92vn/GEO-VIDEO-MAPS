import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LOCAL_RENDER_SECRET_HEADER, LocalRenderStatusSchema } from '@geovideo/cloud-contract';
import { exampleSpec } from '@geovideo/scene-spec';
import { RenderCancelledError } from '../src/errors.js';
import { RenderService, overallProgress } from '../src/service.js';
import type { ServiceRenderRequest, ServiceRenderResult } from '../src/service.js';

const SECRET = 'render-secret-0123456789abcdef';
let dir: string;
let service: RenderService;
let base: string;

/** A renderer the test controls: each call returns a promise resolved by `finish` / rejected by `fail`. */
class Gate {
  requests: ServiceRenderRequest[] = [];
  private pending: { resolve: (r: ServiceRenderResult) => void; reject: (e: Error) => void }[] = [];
  readonly renderer = (req: ServiceRenderRequest): Promise<ServiceRenderResult> => {
    this.requests.push(req);
    return new Promise((resolve, reject) => {
      this.pending.push({ resolve, reject });
      req.signal.addEventListener('abort', () => reject(new RenderCancelledError()), {
        once: true,
      });
    });
  };
  async finish(index = 0): Promise<void> {
    const req = this.requests[index]!;
    await writeFile(req.outPath, Buffer.from('FAKE-MP4-DATA'));
    this.pending[index]?.resolve({
      sizeBytes: 13,
      durationSec: 5.5,
      width: 1280,
      height: 720,
      fps: 30,
      hasAudio: true,
    });
  }
  fail(message: string, index = 0): void {
    this.pending[index]?.reject(new Error(message));
  }
}
let gate: Gate;

const headers = (extra: Record<string, string> = {}) => ({
  [LOCAL_RENDER_SECRET_HEADER]: SECRET,
  ...extra,
});
const get = (path: string, h = headers()) => fetch(`${base}${path}`, { headers: h });
const post = (path: string, body: unknown, h = headers({ 'content-type': 'application/json' })) =>
  fetch(`${base}${path}`, { method: 'POST', headers: h, body: JSON.stringify(body) });
const statusOf = async (id: string) =>
  LocalRenderStatusSchema.parse(await (await get(`/render/${id}`)).json());
const until = async (fn: () => Promise<boolean>) => {
  for (let i = 0; i < 100; i++) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('condition not reached');
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'rw-service-'));
  gate = new Gate();
  service = new RenderService({ secret: SECRET, outDir: dir, renderer: gate.renderer, port: 0 });
  base = `http://127.0.0.1:${await service.listen()}`;
});
afterEach(async () => {
  await service.close();
  await rm(dir, { recursive: true, force: true });
});

describe('RenderService', () => {
  it('refuses short secrets and non-loopback hosts', () => {
    expect(() => new RenderService({ secret: 'short', outDir: dir })).toThrow(/at least/);
    expect(() => new RenderService({ secret: SECRET, outDir: dir, host: '0.0.0.0' })).toThrow(
      /loopback/,
    );
    expect(() => new RenderService({ secret: SECRET, outDir: dir, host: '192.168.1.5' })).toThrow(
      /loopback/,
    );
  });

  it('requires the shared secret on every endpoint', async () => {
    expect((await fetch(`${base}/health`)).status).toBe(401);
    expect(
      (await get('/health', { [LOCAL_RENDER_SECRET_HEADER]: 'wrong-secret-0123456789abc' })).status,
    ).toBe(401);
    expect((await fetch(`${base}/render`, { method: 'POST', body: '{}' })).status).toBe(401);
    expect((await get('/health')).status).toBe(200);
  });

  it('rejects a Host header that is not loopback (DNS rebinding)', async () => {
    const status = await new Promise<number>((resolve, reject) => {
      const url = new URL(base);
      const req = httpRequest(
        {
          host: url.hostname,
          port: url.port,
          path: '/health',
          headers: headers({ host: 'evil.example' }),
        },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on('error', reject);
      req.end();
    });
    expect(status).toBe(403);
  });

  it('runs a render: 202, queued -> running -> done, then serves the MP4', async () => {
    const res = await post('/render', { id: 'rnd_1', spec: exampleSpec });
    expect(res.status).toBe(202);
    await until(async () => (await statusOf('rnd_1')).state === 'running');
    gate.requests[0]!.onProgress({
      stage: 'rendering',
      progress: 0.5,
      renderedFrames: 10,
      encodedFrames: 5,
      totalFrames: 20,
      etaSec: 7,
    });
    const mid = await statusOf('rnd_1');
    expect(mid.progress).toBeCloseTo(0.5, 5); // 0.1 + 0.8 * 0.5
    expect(mid.message).toContain('rendering 10/20');
    expect(mid.output).toBeNull();
    expect((await get('/render/rnd_1/file')).status).toBe(404); // not ready

    await gate.finish();
    await until(async () => (await statusOf('rnd_1')).state === 'done');
    const done = await statusOf('rnd_1');
    expect(done).toMatchObject({
      progress: 1,
      output: {
        fileName: 'video.mp4',
        sizeBytes: 13,
        durationSec: 5.5,
        width: 1280,
        hasAudio: true,
      },
    });
    const file = await get('/render/rnd_1/file');
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('video/mp4');
    expect(file.headers.get('content-length')).toBe('13');
    expect(await file.text()).toBe('FAKE-MP4-DATA');
  });

  it('is idempotent per id and renders one job at a time, in order', async () => {
    await post('/render', { id: 'a', spec: exampleSpec });
    await post('/render', { id: 'a', spec: exampleSpec });
    await post('/render', { id: 'b', spec: exampleSpec });
    await until(async () => gate.requests.length === 1);
    expect((await statusOf('b')).state).toBe('queued');
    expect(gate.requests).toHaveLength(1);
    await gate.finish(0);
    await until(async () => gate.requests.length === 2);
    expect(gate.requests.map((r) => r.id)).toEqual(['a', 'b']);
  });

  it('reports a failed render with its error', async () => {
    await post('/render', { id: 'x', spec: exampleSpec });
    await until(async () => gate.requests.length === 1);
    gate.fail('Chrome crashed');
    await until(async () => (await statusOf('x')).state === 'failed');
    expect((await statusOf('x')).error).toBe('Chrome crashed');
  });

  it('cancels a queued job without ever running it, and aborts a running one', async () => {
    await post('/render', { id: 'run', spec: exampleSpec });
    await post('/render', { id: 'wait', spec: exampleSpec });
    await until(async () => gate.requests.length === 1);
    expect(
      (await fetch(`${base}/render/wait`, { method: 'DELETE', headers: headers() })).status,
    ).toBe(200);
    expect((await statusOf('wait')).state).toBe('cancelled');
    await fetch(`${base}/render/run`, { method: 'DELETE', headers: headers() });
    expect(gate.requests[0]!.signal.aborted).toBe(true);
    await until(async () => (await statusOf('run')).state === 'cancelled');
    expect(gate.requests).toHaveLength(1); // 'wait' never started
  });

  it('DELETE of a finished job forgets it and frees the disk', async () => {
    await post('/render', { id: 'fin', spec: exampleSpec });
    await until(async () => gate.requests.length === 1);
    await gate.finish();
    await until(async () => (await statusOf('fin')).state === 'done');
    expect(
      (await fetch(`${base}/render/fin`, { method: 'DELETE', headers: headers() })).status,
    ).toBe(200);
    expect((await get('/render/fin')).status).toBe(404);
  });

  it('validates input: bad ids, bad JSON, invalid specs (422 with issues), oversized bodies', async () => {
    expect((await post('/render', { id: '../evil', spec: exampleSpec })).status).toBe(400);
    expect(
      (await fetch(`${base}/render`, { method: 'POST', headers: headers(), body: '{nope' })).status,
    ).toBe(400);
    const bad = await post('/render', { id: 'bad', spec: { meta: 1 } });
    expect(bad.status).toBe(422);
    expect(((await bad.json()) as { issues: string[] }).issues.length).toBeGreaterThan(0);
    const huge = await fetch(`${base}/render`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ id: 'big', spec: 'x'.repeat(5 * 1024 * 1024) }),
    });
    expect(huge.status).toBe(413);
    expect((await get('/render/..%2F..')).status).toBe(404);
    expect((await get('/nope')).status).toBe(404);
    expect(gate.requests).toHaveLength(0);
  });

  it('maps stage progress onto one 0..1 bar', () => {
    const p = (stage: 'bundling' | 'rendering' | 'encoding' | 'done', progress: number) =>
      overallProgress({ stage, progress, renderedFrames: 0, encodedFrames: 0, totalFrames: 1 });
    expect([
      p('bundling', 1),
      p('rendering', 0),
      p('rendering', 1),
      p('encoding', 1),
      p('done', 1),
    ]).toEqual([0.1, 0.1, 0.9, 0.99, 1]);
  });
});
