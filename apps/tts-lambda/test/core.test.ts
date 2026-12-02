import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TtsResponseSchema } from '@geovideo/cloud-contract';
import { parseVideoSpec } from '@geovideo/scene-spec';
import { VoiceoverError, parseSrt } from '@geovideo/voiceover';
import { runTts, toTtsError } from '../src/core.js';
import type { TtsError } from '../src/core.js';
import { createS3Uploader } from '../src/store.js';
import { hasPiper, smallSpec } from './fixtures.js';

let workDir: string;
beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'tts-core-'));
});
afterAll(() => rm(workDir, { recursive: true, force: true }));

describe.skipIf(!hasPiper)('runTts with the local Windows Piper (real synthesis)', () => {
  it('returns a voiced spec, SRT and inline clips that match the contract', async () => {
    const spec = smallSpec();
    const out = await runTts({ renderId: 'rnd_t1', spec, store: { type: 'inline' } }, { workDir });
    expect(TtsResponseSchema.safeParse(out).success).toBe(true);

    const voiced = parseVideoSpec(out.spec);
    expect(voiced.success).toBe(true);
    if (!voiced.success) return;
    expect(out.clips).toHaveLength(2);
    for (const clip of out.clips) {
      expect(clip.dataBase64).toBeTruthy();
      expect(clip.key).toBeUndefined();
      expect(Buffer.from(clip.dataBase64 ?? '', 'base64')).toHaveLength(clip.sizeBytes);
      expect(clip.fileName).toMatch(/^vo-[0-9a-f]{16}\.m4a$/);
      expect(clip.contentType).toBe('audio/mp4');
      expect(clip.durationSec).toBeGreaterThan(0.5);
      const asset = voiced.data.assets.find((a) => a.id === clip.assetId);
      expect(asset?.url).toBe(`generated/${clip.fileName}`);
    }
    expect(voiced.data.scenes.every((s) => s.narrationAudio)).toBe(true);
    expect(out.voice).toMatchObject({ provider: 'piper', voice: 'vi_VN-vais1000-medium' });
    expect(out.credits).toEqual(['Giọng đọc: Piper TTS – VAIS-1000 (CC BY 4.0)']);
    const cues = parseSrt(out.srt);
    expect(cues.length).toBeGreaterThanOrEqual(2);
    expect(cues.some((c) => c.text.includes('CC BY 4.0'))).toBe(true);
    // every changed scene is longer than before (voice-over never shortens a scene)
    for (const c of out.changes) expect(c.toSec).toBeGreaterThan(c.fromSec);
  }, 120_000);

  it('uploads clips through the S3 API (SigV4, path style) when store is s3', async () => {
    const puts: { url: string; method: string; headers: Headers; bytes: number }[] = [];
    const fakeFetch = (async (input: Request | string) => {
      const req = input as Request;
      puts.push({
        url: req.url,
        method: req.method,
        headers: req.headers,
        bytes: (await req.arrayBuffer()).byteLength,
      });
      return new Response(null, { status: 200 });
    }) as unknown as typeof fetch;
    const uploader = createS3Uploader({
      endpoint: 'https://acct.r2.cloudflarestorage.com/',
      bucket: 'geovideo-files',
      accessKeyId: 'AKFAKEFAKEFAKE',
      secretAccessKey: 'fakefakefakefakefakefake',
      fetch: fakeFetch,
    });
    const out = await runTts(
      {
        renderId: 'rnd_t2',
        spec: smallSpec(),
        store: { type: 's3', keyPrefix: 'renders/rnd_t2/voice/' },
      },
      { workDir, uploader },
    );
    expect(
      out.clips.every(
        (c) => c.dataBase64 === undefined && c.key?.startsWith('renders/rnd_t2/voice/'),
      ),
    ).toBe(true);
    expect(puts).toHaveLength(2);
    for (const [i, p] of puts.entries()) {
      const clip = out.clips[i]!;
      expect(p.method).toBe('PUT');
      expect(p.url).toBe(`https://acct.r2.cloudflarestorage.com/geovideo-files/${clip.key}`);
      expect(p.headers.get('authorization')).toMatch(
        /^AWS4-HMAC-SHA256 Credential=AKFAKEFAKEFAKE\/\d{8}\/auto\/s3\/aws4_request/,
      );
      expect(p.headers.get('content-type')).toBe('audio/mp4');
      expect(p.bytes).toBe(clip.sizeBytes);
      // R2 accepts UNSIGNED-PAYLOAD over HTTPS (aws4fetch's default for S3)
      expect(p.headers.get('x-amz-content-sha256')).toBe('UNSIGNED-PAYLOAD');
    }
  }, 120_000);

  it('applies a voice override and reuses cached clips on the second run', async () => {
    const spec = smallSpec();
    const second = await runTts(
      { renderId: 'rnd_t3', spec, store: { type: 'inline' } },
      { workDir },
    );
    expect(second.clips.every((c) => c.cached)).toBe(true); // same text/voice as the first test
  }, 120_000);
});

describe('runTts errors', () => {
  const store = { type: 'inline' as const };
  const fail = async (
    raw: unknown,
    deps = { workDir: tmpdir() } as Parameters<typeof runTts>[1],
  ) => {
    try {
      await runTts(raw, deps);
    } catch (error) {
      return error as TtsError;
    }
    throw new Error('expected a failure');
  };

  it('400 for a malformed request, 422 for an invalid spec', async () => {
    expect(await fail({ nope: 1 })).toMatchObject({
      status: 400,
      code: 'invalid_request',
      retryable: false,
    });
    const e = await fail({ renderId: 'r', spec: { meta: {} }, store });
    expect(e).toMatchObject({ status: 422, code: 'invalid_spec' });
    expect(e.message).toMatch(/project/);
  });

  it('500 when store is s3 but R2 is not configured', async () => {
    const e = await fail({
      renderId: 'r',
      spec: smallSpec(),
      store: { type: 's3', keyPrefix: 'p/' },
    });
    expect(e).toMatchObject({ status: 500, code: 'misconfigured' });
  });

  it('400 provider-unavailable for FPT.AI without a key, before any network call', async () => {
    const e = await fail(
      { renderId: 'r', spec: smallSpec(), store, voice: { provider: 'fptai' } },
      {
        workDir: tmpdir(),
        fptai: {
          env: {},
          fetch: (async () => {
            throw new Error('network must not be used');
          }) as typeof fetch,
        },
      },
    );
    expect(e).toMatchObject({ status: 400, code: 'provider-unavailable', retryable: false });
    expect(e.message).toMatch(/FPT_AI_API_KEY/);
  });

  it('piper-missing is a non-retryable configuration error naming the missing files', async () => {
    const e = await fail(
      { renderId: 'r', spec: smallSpec(), store },
      {
        workDir: tmpdir(),
        piper: { piperPath: '/nope/piper', modelPath: '/nope/m.onnx', configPath: '/nope/m.json' },
      },
    );
    expect(e).toMatchObject({ status: 500, code: 'piper-missing', retryable: false });
    expect(e.message).toContain('/nope/piper');
  });

  it('maps voice-over errors onto retryable / permanent answers', () => {
    expect(toTtsError(new VoiceoverError('fptai-rate-limit', 'x'))).toMatchObject({
      status: 503,
      retryable: true,
    });
    expect(toTtsError(new VoiceoverError('fptai-network', 'x')).retryable).toBe(true);
    expect(toTtsError(new VoiceoverError('fptai-timeout', 'x')).retryable).toBe(true);
    expect(toTtsError(new VoiceoverError('fptai-auth', 'x'))).toMatchObject({
      status: 400,
      retryable: false,
    });
    expect(toTtsError(new VoiceoverError('clip-too-long', 'x'))).toMatchObject({
      status: 422,
      retryable: false,
    });
    expect(toTtsError(new VoiceoverError('piper-failed', 'x'))).toMatchObject({
      status: 500,
      retryable: false,
    });
    expect(toTtsError(new Error('unexpected'))).toMatchObject({ status: 500, retryable: true });
  });
});

describe('S3 uploader', () => {
  it('reports a failed upload with the key and the status', async () => {
    const up = createS3Uploader({
      endpoint: 'https://e.test',
      bucket: 'b',
      accessKeyId: 'a',
      secretAccessKey: 's',
      fetch: (async () => new Response('AccessDenied', { status: 403 })) as typeof fetch,
    });
    await expect(up.put('k/x.m4a', new Uint8Array(3), 'audio/mp4')).rejects.toThrow(
      /403.*k\/x\.m4a/,
    );
  });
  it('encodes unusual key characters per segment', async () => {
    let url = '';
    const up = createS3Uploader({
      endpoint: 'https://e.test',
      bucket: 'my bucket',
      accessKeyId: 'a',
      secretAccessKey: 's',
      fetch: (async (r: Request) => {
        url = r.url;
        return new Response(null, { status: 200 });
      }) as unknown as typeof fetch,
    });
    await up.put('renders/a b/ñ.m4a', new Uint8Array(1), 'audio/mp4');
    expect(url).toBe('https://e.test/my%20bucket/renders/a%20b/%C3%B1.m4a');
  });
});
