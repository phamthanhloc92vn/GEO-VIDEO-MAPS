import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { exampleSpec } from '@geovideo/scene-spec';
import type { VideoSpec } from '@geovideo/scene-spec';
import { parseSrt } from '@geovideo/voiceover/subtitles';
import type { TtsProvider } from '@geovideo/voiceover';
import {
  GENERATED_DIR,
  describeVoice,
  GENERATED_PREFIX,
  copyClipsIntoBundle,
  prepareVoiceover,
  srtPathFor,
  writeSrt,
} from '../src/voiceover.js';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'rw-vo-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const fake: TtsProvider = {
  id: 'piper',
  defaultVoice: 'fake',
  credit: 'Giọng đọc: Piper TTS – VAIS-1000 (CC BY 4.0)',
  cacheKey: (text) => text,
  async synthesize(text, request) {
    await writeFile(request.outFile, 'audio');
    return { file: request.outFile, durationSec: text.length * 0.07 };
  },
};

describe('paths', () => {
  it('writes generated clips under apps/studio/public/generated (gitignored)', () => {
    expect(GENERATED_DIR.replace(/\\/g, '/')).toMatch(/apps\/studio\/public\/generated$/);
    expect(GENERATED_PREFIX).toBe('generated/');
  });

  it('puts the SRT next to the mp4 with the same base name', () => {
    expect(srtPathFor(join('a', 'b', 'video.mp4'))).toBe(join('a', 'b', 'video.srt'));
    expect(srtPathFor('video.final.mp4')).toBe('video.final.srt');
  });
});

describe('prepareVoiceover', () => {
  it('returns a voiced spec and an SRT that parses, including the credit cue', async () => {
    const spec: VideoSpec = structuredClone(exampleSpec);
    const {
      spec: voiced,
      result,
      srt,
    } = await prepareVoiceover(spec, { provider: fake, outDir: dir });
    expect(voiced).not.toBe(spec);
    expect(result.clips.length).toBeGreaterThan(0);
    for (const s of voiced.scenes.filter((x) => x.narration)) {
      expect(s.narrationAudio?.assetId).toBe(`vo-${s.id}`);
    }
    const cues = parseSrt(srt);
    expect(cues.length).toBeGreaterThan(result.clips.length);
    expect(cues.some((c) => c.text.includes('CC BY 4.0'))).toBe(true);
    for (let i = 1; i < cues.length; i++) {
      expect(cues[i]!.startSec).toBeGreaterThanOrEqual(cues[i - 1]!.startSec);
    }
  });

  it('fails with the setup hint when Piper is not installed', async () => {
    await expect(
      prepareVoiceover(structuredClone(exampleSpec), {
        piperPath: join(dir, 'nope', 'piper.exe'),
        modelPath: join(dir, 'nope.onnx'),
        configPath: join(dir, 'nope.json'),
        outDir: dir,
      }),
    ).rejects.toMatchObject({
      code: 'piper-missing',
      message: expect.stringContaining('npm run setup:piper'),
    });
  });

  it('reports the FPT.AI provider error (not a Piper error) for a spec that names fptai', async () => {
    const spec: VideoSpec = structuredClone(exampleSpec);
    spec.audio!.voice = { provider: 'fptai', voice: 'banmai' };
    await expect(
      prepareVoiceover(spec, {
        outDir: dir,
        piperPath: join(dir, 'nope'),
        fptai: { env: {} },
      }),
    ).rejects.toMatchObject({
      code: 'provider-unavailable',
      message: expect.stringContaining('FPT_AI_API_KEY'),
    });
  });

  it('--voice-provider fptai without a key fails fast with the key hint: no request, no Piper', async () => {
    let requests = 0;
    const onVoice: string[] = [];
    await expect(
      prepareVoiceover(structuredClone(exampleSpec), {
        outDir: dir,
        piperPath: join(dir, 'nope'),
        voice: { provider: 'fptai' },
        fptai: {
          env: {},
          fetch: (async () => {
            requests++;
            return new Response('');
          }) as typeof fetch,
        },
        onVoice: (v) => onVoice.push(v.provider),
      }),
    ).rejects.toMatchObject({
      code: 'provider-unavailable',
      message: expect.stringMatching(/\$env:FPT_AI_API_KEY/),
    });
    expect(requests).toBe(0);
    expect(onVoice).toEqual([]); // no "text is sent to FPT.AI" announcement without a key
  });

  it('with a key, an fptai override selects the FPT.AI provider (fake fetch, no network)', async () => {
    const posted: { voice: string; speed: string }[] = [];
    const fetchFake = (async (url: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'POST') {
        const h = init.headers as Record<string, string>;
        posted.push({ voice: h.voice!, speed: h.speed! });
        return new Response(
          JSON.stringify({ error: 0, async: 'https://f.fpt.ai/a.mp3', request_id: 'r' }),
        );
      }
      return new Response(new Uint8Array([0x49, 0x44, 0x33, 1, 2, 3]));
    }) as typeof fetch;
    const announced: string[] = [];
    const { spec, result } = await prepareVoiceover(structuredClone(exampleSpec), {
      outDir: dir,
      piperPath: join(dir, 'nope'),
      voice: { provider: 'fptai', voice: 'leminh', speed: 1 },
      onVoice: (v) => announced.push(`${v.provider}/${v.voice}/${v.speed}`),
      fptai: {
        apiKey: 'k-test',
        fetch: fetchFake,
        sleep: async () => {},
        ffmpeg: {
          runner: async (command, args) => {
            if (command === 'ffprobe') return { code: 0, stdout: '3', stderr: '' };
            const o = args.at(-1)!;
            if (o !== '-') await writeFile(o, 'm4a');
            return {
              code: 0,
              stdout: '',
              stderr:
                '{"input_i":"-20","input_tp":"0","input_lra":"3","input_thresh":"-30","target_offset":"0"}',
            };
          },
        },
      },
    });
    expect(announced).toEqual(['fptai/leminh/1']);
    expect(posted.length).toBe(result.clips.length);
    expect(posted.every((p) => p.voice === 'leminh' && p.speed === '1')).toBe(true);
    expect(spec.audio?.voice).toEqual({ provider: 'fptai', voice: 'leminh', speed: 1 });
    expect(spec.audio?.credits).toBeUndefined(); // no CC BY line for FPT.AI
  });
});

describe('writeSrt / copyClipsIntoBundle', () => {
  it('writes UTF-8 SRT text next to the video', async () => {
    const path = await writeSrt(
      join(dir, 'out', 'v.mp4'),
      '1\n00:00:00,000 --> 00:00:01,000\nChào\n',
    );
    expect(path).toBe(join(dir, 'out', 'v.srt'));
    expect(await readFile(path, 'utf8')).toContain('Chào');
  });

  it('copies clips into <bundle>/public/generated and skips ones already there', async () => {
    const clip = join(dir, 'vo-abc.m4a');
    await writeFile(clip, 'audio-bytes');
    const bundle = join(dir, 'bundle');
    expect(await copyClipsIntoBundle(bundle, [clip])).toBe(1);
    const copied = join(bundle, 'public', 'generated', 'vo-abc.m4a');
    expect((await stat(copied)).size).toBe('audio-bytes'.length);
    expect(await copyClipsIntoBundle(bundle, [clip])).toBe(0);
  });

  it('does nothing for URL bundles or no files', async () => {
    expect(await copyClipsIntoBundle('http://localhost:3000', ['x'])).toBe(0);
    expect(await copyClipsIntoBundle(dir, [])).toBe(0);
  });
});

describe('describeVoice', () => {
  it('says that FPT.AI receives the narration text, and that Piper is local', () => {
    expect(describeVoice({ provider: 'fptai', voice: 'banmai' })).toMatch(
      /GỬI tới máy chủ FPT\.AI/,
    );
    expect(describeVoice({ provider: 'fptai', voice: 'banmai', speed: 2 })).toContain('tốc độ 2');
    expect(describeVoice({ provider: 'piper', voice: 'v' })).toMatch(/Piper \(chạy trên máy\)/);
  });
});
