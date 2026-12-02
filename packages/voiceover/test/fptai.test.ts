import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  FPTAI_ENDPOINT,
  FPTAI_MAX_CHARS,
  FPTAI_VOICES,
  VoiceoverError,
  applyVoiceOverride,
  createFptAiProvider,
  parseVoiceFlags,
  splitForFptAi,
} from '../src/index.js';
import type { CommandRunner, RunResult } from '../src/index.js';

const KEY = 'sk-test-SECRET-0123456789';
const AUDIO_URL = 'https://file01.fpt.ai/text2speech-v5/abc.mp3';
const MP3 = new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 1, 2, 3, 4, 5]);

const LOUDNORM_JSON = `{
  "input_i" : "-20.31", "input_tp" : "0.00", "input_lra" : "3.10",
  "input_thresh" : "-30.9", "target_offset" : "0.12"
}`;

function unexpectedSuccess(): never {
  throw new Error('expected the call to fail');
}

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'vo-fpt-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

interface Req {
  url: string;
  init: RequestInit;
}
type Handler = (req: Req, n: number) => Response | Promise<Response> | Error;

/** Fake fetch: records every call; `handler` decides the response (or throws when given an Error). */
function fakeFetch(handler: Handler) {
  const calls: Req[] = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    const req = { url: String(url), init: init ?? {} };
    calls.push(req);
    const r = await handler(req, calls.length);
    if (r instanceof Error) throw r;
    return r;
  }) as typeof fetch;
  return { fn, calls };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (async_ = AUDIO_URL) =>
  json({ error: 0, async: async_, request_id: 'req-1', message: 'ok' });
const audio = () => new Response(MP3, { status: 200 });

/** Fake clock: sleep advances `now`. */
function fakeClock() {
  let t = 1_000_000;
  const sleeps: number[] = [];
  return {
    sleeps,
    now: () => t,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      t += ms;
    },
  };
}

function fakeRunner(calls: { command: string; args: readonly string[] }[] = []): CommandRunner {
  return async (command, args) => {
    calls.push({ command, args });
    const okRes: RunResult = { code: 0, stdout: '', stderr: '' };
    if (command === 'ffprobe') return { ...okRes, stdout: '4.5\n' };
    const out = args.at(-1)!;
    if (out !== '-') await writeFile(out, 'out');
    return { ...okRes, stderr: LOUDNORM_JSON };
  };
}

function make(handler: Handler, extra: Parameters<typeof createFptAiProvider>[0] = {}) {
  const f = fakeFetch(handler);
  const clock = fakeClock();
  const ffcalls: { command: string; args: readonly string[] }[] = [];
  const provider = createFptAiProvider({
    apiKey: KEY,
    fetch: f.fn,
    sleep: clock.sleep,
    now: clock.now,
    ffmpeg: { runner: fakeRunner(ffcalls) },
    ...extra,
  });
  return { provider, f, clock, ffcalls };
}

const standard: Handler = (req) => (req.init.method === 'POST' ? ok() : audio());
const out = () => join(dir, 'clip.tmp.m4a');

describe('createFptAiProvider: request shape', () => {
  it('POSTs the raw UTF-8 text with api_key / voice / speed / format headers', async () => {
    const { provider, f } = make(standard);
    const res = await provider.synthesize('Xin chào các bạn.', {
      voice: 'lannhi',
      speed: -2,
      outFile: out(),
    });
    expect(res).toEqual({ file: out(), durationSec: 4.5 });
    const post = f.calls[0]!;
    expect(post.url).toBe(FPTAI_ENDPOINT);
    expect(post.url).toBe('https://api.fpt.ai/hmi/tts/v5');
    expect(post.init.method).toBe('POST');
    const h = post.init.headers as Record<string, string>;
    expect(h).toMatchObject({
      api_key: KEY,
      voice: 'lannhi',
      speed: '-2',
      format: 'mp3',
      'Cache-Control': 'no-cache',
      'Content-Type': 'text/plain; charset=utf-8',
    });
    expect(Buffer.from(post.init.body as Uint8Array).toString('utf8')).toBe('Xin chào các bạn.');
  });

  it('defaults speed to 0, downloads the async URL WITHOUT the api key, and leaves no temp files', async () => {
    const { provider, f } = make(standard);
    await provider.synthesize('Xin chào các bạn.', { voice: 'banmai', outFile: out() });
    expect((f.calls[0]!.init.headers as Record<string, string>).speed).toBe('0');
    const get = f.calls[1]!;
    expect(get.url).toBe(AUDIO_URL);
    expect(get.init.method).toBe('GET');
    expect(JSON.stringify(get.init.headers ?? {})).not.toContain(KEY);
    expect(get.init.headers).toBeUndefined();
    expect(await readdir(dir)).toEqual(['clip.tmp.m4a']); // only the clip, no raw files
  });

  it('trims + loudness-normalizes through finalizeClip (same target as Piper)', async () => {
    const { provider, ffcalls } = make(standard);
    await provider.synthesize('Xin chào các bạn.', { voice: 'banmai', outFile: out() });
    const ff = ffcalls.filter((c) => c.command === 'ffmpeg');
    expect(ff).toHaveLength(2);
    const af = ff[0]!.args[ff[0]!.args.indexOf('-af') + 1]!;
    expect(af).toContain('silenceremove');
    expect(af).toContain('loudnorm=I=-15:TP=-1.5');
  });
});

describe('polling', () => {
  it('polls until the file is ready (404, 403, empty 200, then audio) with a growing delay', async () => {
    const statuses = [404, 403, 'empty', 200] as const;
    let gets = 0;
    const { provider, f, clock } = make((req) => {
      if (req.init.method === 'POST') return ok();
      const s = statuses[gets++]!;
      if (s === 200) return audio();
      if (s === 'empty') return new Response('', { status: 200 });
      return new Response('nope', { status: s });
    });
    await provider.synthesize('Xin chào các bạn.', { voice: 'banmai', outFile: out() });
    expect(f.calls.filter((c) => c.init.method === 'GET')).toHaveLength(4);
    expect(clock.sleeps).toEqual([1500, 2250, 3375, 5000]);
  });

  it('keeps polling through a network blip', async () => {
    let gets = 0;
    const { provider } = make((req) => {
      if (req.init.method === 'POST') return ok();
      return gets++ === 0 ? new Error('socket hang up') : audio();
    });
    await expect(
      provider.synthesize('Xin chào các bạn.', { voice: 'banmai', outFile: out() }),
    ).resolves.toMatchObject({ durationSec: 4.5 });
  });

  it('times out with a clear error carrying the request_id', async () => {
    const { provider, clock } = make(
      (req) => (req.init.method === 'POST' ? ok() : new Response('', { status: 404 })),
      { pollTimeoutMs: 20_000 },
    );
    const err = await provider
      .synthesize('Xin chào các bạn.', { voice: 'banmai', outFile: out() })
      .then(unexpectedSuccess, (e: unknown) => e as VoiceoverError);
    expect(err).toBeInstanceOf(VoiceoverError);
    expect(err.code).toBe('fptai-timeout');
    expect(err.message).toContain('req-1');
    expect(err.message).toContain('20 giây');
    expect(clock.sleeps.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(20_000);
  });
});

describe('error mapping', () => {
  const run = (p: ReturnType<typeof make>) =>
    p.provider
      .synthesize('Xin chào các bạn.', { voice: 'banmai', outFile: out() })
      .then(unexpectedSuccess, (e: unknown) => e as VoiceoverError);

  it.each([401, 403])('HTTP %i -> fptai-auth, key not in the message', async (status) => {
    const err = await run(make(() => new Response(`bad key ${KEY}`, { status })));
    expect(err.code).toBe('fptai-auth');
    expect(err.message).toMatch(/từ chối API key/);
    expect(err.message).not.toContain(KEY);
  });

  it('HTTP 429 -> fptai-rate-limit', async () => {
    const err = await run(make(() => new Response('', { status: 429 })));
    expect(err.code).toBe('fptai-rate-limit');
  });

  it('other HTTP errors -> fptai-http (body scrubbed of the key)', async () => {
    const err = await run(make(() => new Response(`oops ${KEY}`, { status: 500 })));
    expect(err.code).toBe('fptai-http');
    expect(err.message).toContain('500');
    expect(err.message).not.toContain(KEY);
  });

  it('error != 0 surfaces FPT.AI message and request_id', async () => {
    const err = await run(
      make(() => json({ error: 7, message: 'Hết hạn mức', request_id: 'r-9', async: '' })),
    );
    expect(err.code).toBe('fptai-api');
    expect(err.message).toContain('Hết hạn mức');
    expect(err.message).toContain('error=7');
    expect(err.message).toContain('r-9');
  });

  it('non-JSON answer -> fptai-api', async () => {
    const err = await run(make(() => new Response('<html>', { status: 200 })));
    expect(err.code).toBe('fptai-api');
  });

  it('network failure -> fptai-network, key scrubbed even if the cause mentions it', async () => {
    const err = await run(make(() => new Error(`connect ECONNREFUSED using ${KEY}`)));
    expect(err.code).toBe('fptai-network');
    expect(err.message).not.toContain(KEY);
  });

  it.each([
    ['http://file.fpt.ai/a.mp3'],
    ['ftp://file.fpt.ai/a.mp3'],
    ['https://user:pw@file.fpt.ai/a.mp3'],
    ['not a url'],
    [''],
  ])('rejects the async URL %j without fetching it', async (bad) => {
    const p = make(() => ok(bad));
    const err = await run(p);
    expect(err.code).toBe('fptai-api');
    expect(p.f.calls).toHaveLength(1); // only the POST
  });

  it('a missing async field is rejected too', async () => {
    const err = await run(make(() => json({ error: 0, request_id: 'x' })));
    expect(err.code).toBe('fptai-api');
  });
});

describe('API key handling', () => {
  it('reads FPT_AI_API_KEY from env and sends it as api_key', async () => {
    const f = fakeFetch(standard);
    const clock = fakeClock();
    const provider = createFptAiProvider({
      env: { FPT_AI_API_KEY: '  env-key  ' },
      fetch: f.fn,
      sleep: clock.sleep,
      now: clock.now,
      ffmpeg: { runner: fakeRunner() },
    });
    await provider.synthesize('Xin chào các bạn.', { voice: 'banmai', outFile: out() });
    expect((f.calls[0]!.init.headers as Record<string, string>).api_key).toBe('env-key');
  });

  it('missing key -> provider-unavailable with setup instructions', () => {
    for (const apiKey of [undefined, '', '   ']) {
      try {
        createFptAiProvider({ apiKey, env: {} });
        expect.unreachable();
      } catch (e) {
        expect((e as VoiceoverError).code).toBe('provider-unavailable');
        expect((e as Error).message).toContain('FPT_AI_API_KEY');
        expect((e as Error).message).toContain('$env:FPT_AI_API_KEY');
      }
    }
  });

  it('the key is not part of the cache key, which does include provider, voice, speed, text', () => {
    const a = make(standard).provider;
    const b = createFptAiProvider({ apiKey: 'another-key' });
    const opts = { voice: 'banmai', speed: 1 };
    expect(a.cacheKey('Xin chào.', opts)).not.toContain(KEY);
    expect(a.cacheKey('Xin chào.', opts)).toBe(b.cacheKey('Xin chào.', opts));
    const base = a.cacheKey('Xin chào.', opts);
    expect(base).toContain('fptai');
    expect(base).toContain('banmai');
    expect(a.cacheKey('Xin chào.', { voice: 'lannhi', speed: 1 })).not.toBe(base);
    expect(a.cacheKey('Xin chào.', { voice: 'banmai', speed: 2 })).not.toBe(base);
    expect(a.cacheKey('Tạm biệt.', opts)).not.toBe(base);
    expect(a.cacheKey('Xin chào.', { voice: 'banmai' })).toBe(
      a.cacheKey('Xin chào.', { voice: 'banmai', speed: 0 }),
    );
    expect(a.cacheKey('Xin   chào.', opts)).toBe(base); // whitespace-normalized
  });

  it('has no credit line and the documented identity', () => {
    const p = make(standard).provider;
    expect(p.id).toBe('fptai');
    expect(p.defaultVoice).toBe('banmai');
    expect(p.credit).toBeUndefined();
  });
});

describe('validation', () => {
  it('lists the valid ids for an unknown voice and sends no request', async () => {
    const p = make(standard);
    const err = await p.provider
      .synthesize('Xin chào các bạn.', { voice: 'female', outFile: out() })
      .then(unexpectedSuccess, (e: unknown) => e as VoiceoverError);
    expect(err.code).toBe('fptai-invalid-input');
    for (const v of FPTAI_VOICES) expect(err.message).toContain(v.id);
    expect(p.f.calls).toHaveLength(0);
  });

  it.each([4, -4, 1.5, Number.NaN])('rejects speed %s', async (speed) => {
    const p = make(standard);
    await expect(
      p.provider.synthesize('Xin chào các bạn.', { voice: 'banmai', speed, outFile: out() }),
    ).rejects.toMatchObject({ code: 'fptai-invalid-input' });
    expect(p.f.calls).toHaveLength(0);
  });

  it('rejects text shorter than 3 characters', async () => {
    const p = make(standard);
    await expect(
      p.provider.synthesize('Ừ', { voice: 'banmai', outFile: out() }),
    ).rejects.toMatchObject({ code: 'fptai-invalid-input' });
    expect(p.f.calls).toHaveLength(0);
  });
});

describe('long text', () => {
  const sentence = 'Đây là một câu khá dài để thử cắt văn bản theo ranh giới câu. ';

  it('splitForFptAi packs sentences into parts of at most 5000 characters', () => {
    const text = sentence.repeat(200).trim(); // ~12.4k chars
    const parts = splitForFptAi(text);
    expect(parts.length).toBeGreaterThanOrEqual(3);
    for (const p of parts) {
      expect(p.length).toBeLessThanOrEqual(FPTAI_MAX_CHARS);
      expect(p.length).toBeGreaterThanOrEqual(3);
      expect(p.endsWith('.')).toBe(true); // cut at sentence ends
    }
    expect(parts.join(' ')).toBe(text);
  });

  it('cuts a single huge sentence at whitespace and never leaves a tiny tail', () => {
    const huge = 'từ '.repeat(3000).trim(); // no punctuation
    const parts = splitForFptAi(huge);
    expect(parts.length).toBe(2);
    expect(parts.every((p) => p.length <= FPTAI_MAX_CHARS)).toBe(true);
    const tiny = `${'a'.repeat(4990)} ${'b'.repeat(8)}. Ừ.`;
    const p2 = splitForFptAi(tiny);
    expect(p2.at(-1)!.length).toBeGreaterThanOrEqual(3);
    expect(p2.every((p) => p.length <= FPTAI_MAX_CHARS)).toBe(true);
  });

  it('short text stays one part', () => {
    expect(splitForFptAi('Xin chào.')).toEqual(['Xin chào.']);
    expect(splitForFptAi('   ')).toEqual([]);
  });

  it('synthesizes each part in order, concatenates with ffmpeg, then finalizes once', async () => {
    const text = sentence.repeat(200).trim();
    const posted: string[] = [];
    const { provider, ffcalls } = make((req) => {
      if (req.init.method === 'POST') {
        posted.push(Buffer.from(req.init.body as Uint8Array).toString('utf8'));
        return ok();
      }
      return audio();
    });
    const res = await provider.synthesize(text, { voice: 'banmai', outFile: out() });
    expect(res.durationSec).toBe(4.5);
    expect(posted.length).toBeGreaterThanOrEqual(3);
    expect(posted.every((p) => p.length <= FPTAI_MAX_CHARS)).toBe(true);
    expect(posted.join(' ')).toBe(text);
    const ff = ffcalls.filter((c) => c.command === 'ffmpeg');
    const concat = ff[0]!;
    expect(concat.args.join(' ')).toContain(`concat=n=${posted.length}:v=0:a=1`);
    expect(concat.args.filter((a) => a === '-i')).toHaveLength(posted.length);
    expect(ff).toHaveLength(3); // concat + loudnorm pass 1 + pass 2
    expect(await readdir(dir)).toEqual(['clip.tmp.m4a']); // only the clip, no raw/part files
  });
});

describe('voice override helpers', () => {
  const piperVoice = {
    provider: 'piper',
    voice: 'vi_VN-vais1000-medium',
    lengthScale: 1.1,
  } as const;

  it('switching to fptai drops the piper voice id and uses banmai', () => {
    expect(applyVoiceOverride(piperVoice, { provider: 'fptai' })).toEqual({
      provider: 'fptai',
      voice: 'banmai',
    });
    expect(applyVoiceOverride(undefined, { provider: 'fptai', voice: 'leminh', speed: 2 })).toEqual(
      {
        provider: 'fptai',
        voice: 'leminh',
        speed: 2,
      },
    );
  });

  it('keeps the spec settings when only part of the voice is overridden', () => {
    expect(
      applyVoiceOverride({ provider: 'fptai', voice: 'banmai', speed: 1 }, { voice: 'myan' }),
    ).toEqual({ provider: 'fptai', voice: 'myan', speed: 1 });
    expect(applyVoiceOverride(piperVoice, undefined)).toBe(piperVoice);
    expect(applyVoiceOverride(piperVoice, {})).toBe(piperVoice);
  });

  it('validates fptai voice and refuses --voice-speed for piper', () => {
    expect(() =>
      applyVoiceOverride(undefined, { provider: 'fptai', voice: 'female' }),
    ).toThrowError(/banmai/);
    expect(() => applyVoiceOverride(piperVoice, { speed: 1 })).toThrowError(/chỉ dùng cho FPT.AI/);
  });

  it('parseVoiceFlags validates raw strings', () => {
    expect(parseVoiceFlags({ provider: 'fptai', voice: ' banmai ', speed: '-3' })).toEqual({
      provider: 'fptai',
      voice: 'banmai',
      speed: -3,
    });
    expect(parseVoiceFlags({})).toEqual({});
    expect(() => parseVoiceFlags({ provider: 'azure' })).toThrow(/voice-provider/);
    expect(() => parseVoiceFlags({ speed: '4' })).toThrow(/voice-speed/);
    expect(() => parseVoiceFlags({ speed: '1.5' })).toThrow(/voice-speed/);
    expect(() => parseVoiceFlags({ voice: ' ' })).toThrow(/voice/);
  });
});
