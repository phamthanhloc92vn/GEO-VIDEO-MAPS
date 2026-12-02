import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TTS_SECRET_HEADER, TtsResponseSchema } from '@geovideo/cloud-contract';
import { createHandler, depsFromEnv, handleHttp, secretMatches } from '../src/handler.js';
import type { FunctionUrlResult } from '../src/handler.js';
import { hasPiper, smallSpec } from './fixtures.js';

const SECRET = 'tts-secret-0123456789abcdef';
let workDir: string;
beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'tts-handler-'));
});
afterAll(() => rm(workDir, { recursive: true, force: true }));

const post = (body: string, headers: Record<string, string> = { [TTS_SECRET_HEADER]: SECRET }) => ({
  method: 'POST',
  headers,
  body,
});

describe('handleHttp', () => {
  const deps = () => ({ workDir });
  it('405 for other methods, 401 for a wrong or missing secret (checked before parsing)', async () => {
    expect(
      (await handleHttp({ method: 'GET', headers: {}, body: '' }, deps(), SECRET)).status,
    ).toBe(405);
    expect((await handleHttp(post('{}', {}), deps(), SECRET)).status).toBe(401);
    expect(
      (
        await handleHttp(
          post('{}', { [TTS_SECRET_HEADER]: 'wrong-secret-0123456789ab' }),
          deps(),
          SECRET,
        )
      ).status,
    ).toBe(401);
    // header names are case-insensitive
    const ok = await handleHttp(post('{', { 'X-API-KEY': SECRET }), deps(), SECRET);
    expect(ok.status).toBe(400);
  });

  it('refuses to run with a short configured secret (fail closed)', async () => {
    expect(
      (await handleHttp(post('{}', { [TTS_SECRET_HEADER]: 'short' }), deps(), 'short')).status,
    ).toBe(401);
    expect(secretMatches('x', '')).toBe(false);
    expect(secretMatches(undefined, SECRET)).toBe(false);
    expect(secretMatches(SECRET, SECRET)).toBe(true);
  });

  it('400 for bad JSON / bad request, 422 for an invalid spec, with retryable=false', async () => {
    const bad = await handleHttp(post('not json'), deps(), SECRET);
    expect(bad).toMatchObject({
      status: 400,
      body: { error: { code: 'invalid_json', retryable: false } },
    });
    const invalid = await handleHttp(
      post(JSON.stringify({ renderId: 'r', spec: {}, store: { type: 'inline' } })),
      deps(),
      SECRET,
    );
    expect(invalid).toMatchObject({ status: 422, body: { error: { code: 'invalid_spec' } } });
  });

  it.skipIf(!hasPiper)(
    '200 with a contract-valid body for a real request',
    async () => {
      const body = JSON.stringify({
        renderId: 'rnd_h1',
        spec: smallSpec(),
        store: { type: 'inline' },
      });
      const res = await handleHttp(post(body), deps(), SECRET);
      expect(res.status).toBe(200);
      expect(TtsResponseSchema.safeParse(res.body).success).toBe(true);
    },
    120_000,
  );
});

describe('Lambda handler', () => {
  const handler = createHandler(
    () => ({ workDir }),
    () => SECRET,
  );
  const urlEvent = (body: string, extra: Record<string, unknown> = {}) => ({
    version: '2.0',
    headers: { [TTS_SECRET_HEADER]: SECRET },
    requestContext: { http: { method: 'POST' } },
    body,
    isBase64Encoded: false,
    ...extra,
  });

  it('answers Function URL events with statusCode/headers/body', async () => {
    const res = (await handler(urlEvent('{'))) as FunctionUrlResult;
    expect(res.statusCode).toBe(400);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(JSON.parse(res.body).error.code).toBe('invalid_json');
    const unauthorized = (await handler(urlEvent('{}', { headers: {} }))) as FunctionUrlResult;
    expect(unauthorized.statusCode).toBe(401);
  });

  it('decodes base64 bodies', async () => {
    const body = Buffer.from('{"renderId":"r","spec":{},"store":{"type":"inline"}}').toString(
      'base64',
    );
    const res = (await handler(urlEvent(body, { isBase64Encoded: true }))) as FunctionUrlResult;
    expect(res.statusCode).toBe(422);
  });

  it('direct invocation (IAM-protected) runs the job and throws on failure', async () => {
    await expect(
      handler({ renderId: 'r', spec: {}, store: { type: 'inline' } }),
    ).rejects.toMatchObject({ code: 'invalid_spec' });
  });
});

describe('depsFromEnv', () => {
  it('maps environment variables to paths, ffmpeg and the R2 uploader', () => {
    const none = depsFromEnv({});
    expect(none.uploader).toBeUndefined();
    expect(none.workDir).toBe('/tmp/geovideo-tts');
    const full = depsFromEnv({
      TTS_WORK_DIR: '/tmp/x',
      PIPER_PATH: '/var/task/bin/piper/piper',
      PIPER_MODEL: '/var/task/voices/m.onnx',
      PIPER_CONFIG: '/var/task/voices/m.json',
      FFMPEG_PATH: '/var/task/bin/ffmpeg',
      FFPROBE_PATH: '/var/task/bin/ffprobe',
      R2_ENDPOINT: 'https://a.r2.cloudflarestorage.com',
      R2_BUCKET_NAME: 'b',
      R2_ACCESS_KEY_ID: 'k',
      R2_SECRET_ACCESS_KEY: 's',
    });
    expect(full.workDir).toBe('/tmp/x');
    expect(full.piper).toMatchObject({
      piperPath: '/var/task/bin/piper/piper',
      modelPath: '/var/task/voices/m.onnx',
      configPath: '/var/task/voices/m.json',
    });
    expect(full.ffmpeg).toEqual({
      ffmpegPath: '/var/task/bin/ffmpeg',
      ffprobePath: '/var/task/bin/ffprobe',
    });
    expect(full.uploader).toBeDefined();
  });
});
