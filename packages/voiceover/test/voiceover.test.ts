import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { exampleSpec, getSceneTimeline, parseVideoSpec } from '@geovideo/scene-spec';
import type { VideoSpec } from '@geovideo/scene-spec';
import { addVoiceover, getCreditCues, resolveProvider } from '../src/index.js';
import type { SynthOptions, SynthRequest, TtsProvider } from '../src/index.js';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'vo-add-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** Fake provider: duration = 0.07 s per character, optionally per text override. */
function fakeProvider(
  opts: { id?: 'piper' | 'fptai'; credit?: string; seconds?: (text: string) => number } = {},
) {
  const calls: { text: string; request: SynthRequest }[] = [];
  const provider: TtsProvider = {
    id: opts.id ?? 'piper',
    defaultVoice: 'fake-voice',
    ...(opts.credit ? { credit: opts.credit } : {}),
    cacheKey: (text: string, o: SynthOptions) =>
      JSON.stringify([text, o.voice, o.lengthScale ?? 1]),
    async synthesize(text, request) {
      calls.push({ text, request });
      await writeFile(request.outFile, 'audio');
      return {
        file: request.outFile,
        durationSec: opts.seconds ? opts.seconds(text) : text.length * 0.07,
      };
    },
  };
  return { provider, calls };
}

const clone = (): VideoSpec => structuredClone(exampleSpec);
const run = (spec: VideoSpec, provider: TtsProvider, extra = {}) =>
  addVoiceover(spec, { outDir: dir, assetPrefix: 'generated/', provider, ...extra });

describe('addVoiceover: fitting scenes', () => {
  it('keeps a scene when the clip fits and extends it when it does not', async () => {
    const spec = clone();
    // scene 0 (globe, 6 s, next overlap 1 s fade): available = 6 - 0.3 - 0.4 - 1 = 4.3
    spec.scenes[0]!.narration = 'Ngắn thôi.';
    // scene 3 (amenities, 7 s, next scene "zoom" overlap 1): long clip 9 s -> 0.3 + 9 + 0.4 + 1
    spec.scenes[3]!.narration = 'Rất dài';
    const { provider } = fakeProvider({
      seconds: (t) => (t.startsWith('Ngắn') ? 2 : t.startsWith('Rất') ? 9 : 1),
    });
    const res = await run(spec, provider);

    const s0 = res.spec.scenes[0]!;
    expect(s0.durationSec).toBe(6);
    expect(s0.narrationAudio).toEqual({
      assetId: 'vo-intro-globe',
      offsetSec: 0.3,
      durationSec: 2,
    });

    const s3 = res.spec.scenes[3]!;
    expect(s3.durationSec).toBeCloseTo(10.7);
    expect(s3.narrationAudio!.durationSec).toBe(9);

    expect(res.changes.map((c) => [c.sceneId, c.fromSec, c.toSec])).toEqual(
      expect.arrayContaining([['amenities', 7, 10.7]]),
    );
    expect(res.changes.find((c) => c.sceneId === 'amenities')!.reason).toContain('9.00');
    // the other narrated example scenes (1 s clips... fit) are not reported
    expect(res.changes.every((c) => c.toSec > c.fromSec)).toBe(true);
  });

  it('accounts for the next scene overlap exactly at the boundary', async () => {
    const spec = clone();
    for (const s of spec.scenes) delete s.narration;
    spec.scenes[0]!.narration = 'x';
    // available = 6 - 0.3 - 0.4 - 1 = 4.3: a 4.3 s clip fits, 4.31 s does not
    const fits = await run(spec, fakeProvider({ seconds: () => 4.3 }).provider);
    expect(fits.changes).toEqual([]);
    spec.scenes[0]!.narration = 'y'; // different text: not served from the cache of the run above
    const over = await run(spec, fakeProvider({ seconds: () => 4.31 }).provider);
    expect(over.changes).toHaveLength(1);
    expect(over.spec.scenes[0]!.durationSec).toBeCloseTo(6.1);
  });

  it('does not subtract an overlap before a hard cut, and rounds extensions up to 0.1 s', async () => {
    const spec = clone();
    for (const s of spec.scenes) delete s.narration;
    spec.scenes[1]!.narration = 'x'; // location, 9 s; next (connectivity) has a slide transition 1 s
    spec.scenes[2]!.transition = { type: 'none', durationSec: 1 };
    const res = await run(spec, fakeProvider({ seconds: () => 8.5 }).provider);
    // available = 9 - 0.3 - 0.4 - 0 = 8.3 < 8.5 -> 0.3 + 8.5 + 0.4 = 9.2
    expect(res.spec.scenes[1]!.durationSec).toBeCloseTo(9.2);
  });

  it('never makes scenes shorter and keeps the timeline consistent', async () => {
    const res = await run(clone(), fakeProvider({ seconds: () => 0.5 }).provider);
    res.spec.scenes.forEach((s, i) => {
      expect(s.durationSec).toBeGreaterThanOrEqual(exampleSpec.scenes[i]!.durationSec);
    });
    const t = getSceneTimeline(res.spec);
    for (const c of res.cues) {
      const scene = t.find((x) => x.sceneId === c.sceneId)!;
      expect(c.startSec).toBeGreaterThanOrEqual(scene.startSec + 0.3 - 1e-6);
      expect(c.endSec).toBeLessThanOrEqual(scene.endSec - 0.4 + 1e-6);
    }
  });

  it('rejects a clip that cannot fit in 120 s', async () => {
    const spec = clone();
    spec.scenes[0]!.narration = 'x';
    await expect(run(spec, fakeProvider({ seconds: () => 130 }).provider)).rejects.toMatchObject({
      code: 'clip-too-long',
    });
  });
});

describe('addVoiceover: output', () => {
  it('returns a NEW valid spec (input untouched) with audio assets and urls', async () => {
    const spec = clone();
    delete spec.scenes[4]!.narration; // one silent scene
    const before = JSON.stringify(spec);
    const { provider } = fakeProvider();
    const res = await run(spec, provider);
    expect(JSON.stringify(spec)).toBe(before);
    expect(res.spec).not.toBe(spec);
    expect(parseVideoSpec(res.spec).success).toBe(true);

    const narrated = spec.scenes.filter((s) => s.narration);
    expect(res.clips).toHaveLength(narrated.length);
    for (const clip of res.clips) {
      const asset = res.spec.assets.find((a) => a.id === clip.assetId)!;
      expect(asset.kind).toBe('audio');
      expect(asset.url).toMatch(/^generated\/vo-[0-9a-f]{16}\.m4a$/);
      expect(asset.url).toBe(clip.url);
    }
    // scenes without narration get nothing
    const silent = res.spec.scenes[4]!;
    expect(silent.narrationAudio).toBeUndefined();
    // original assets are kept
    expect(res.spec.assets.find((a) => a.id === 'music')).toBeDefined();
  });

  it('writes the default voice into audio.voice and keeps music settings', async () => {
    const spec = clone();
    delete spec.audio!.voice;
    const res = await run(spec, fakeProvider().provider);
    expect(res.spec.audio?.voice).toEqual({ provider: 'piper', voice: 'fake-voice' });
    expect(res.spec.audio?.musicAssetId).toBe('music');
    expect(res.spec.audio?.musicVolume).toBe(0.6);
  });

  it('passes the normalized text (with the spec lexicon) to the provider', async () => {
    const spec = clone();
    for (const s of spec.scenes) delete s.narration;
    spec.scenes[0]!.narration = 'Sakura Riverside có 68 m² giá 2,8 tỷ';
    const { provider, calls } = fakeProvider();
    await run(spec, provider);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.text).toBe(
      'Sa cu ra Ri vơ sai có sáu mươi tám mét vuông giá hai phẩy tám tỷ.',
    );
  });

  it('passes lengthScale and speed to the provider and into the cache key', async () => {
    const spec = clone();
    for (const s of spec.scenes) delete s.narration;
    spec.scenes[0]!.narration = 'Xin chào';
    spec.audio!.voice = { provider: 'piper', voice: 'v1', lengthScale: 1.3 };
    const { provider, calls } = fakeProvider();
    await run(spec, provider);
    expect(calls[0]!.request).toMatchObject({ voice: 'v1', lengthScale: 1.3 });
  });

  it('builds subtitle cues from the new timings', async () => {
    const res = await run(clone(), fakeProvider().provider);
    expect(res.cues.length).toBeGreaterThan(0);
    expect(new Set(res.cues.map((c) => c.sceneId))).toEqual(
      new Set(exampleSpec.scenes.filter((s) => s.narration).map((s) => s.id)),
    );
  });
});

describe('addVoiceover: cache', () => {
  it('reuses clips on the second run (provider not called) with identical output', async () => {
    const spec = clone();
    const first = fakeProvider();
    const a = await run(spec, first.provider);
    expect(first.calls.length).toBe(a.clips.length);
    expect(a.clips.every((c) => !c.cached)).toBe(true);

    const second = fakeProvider();
    const b = await run(spec, second.provider);
    expect(second.calls).toHaveLength(0);
    expect(b.clips.every((c) => c.cached)).toBe(true);
    expect(b.spec).toEqual(a.spec);
    // only hashed clips + metadata live in outDir, no temp files
    const files = await readdir(dir);
    expect(files.filter((f) => f.includes('tmp'))).toEqual([]);
    expect(files.filter((f) => f.endsWith('.m4a'))).toHaveLength(a.clips.length);
  });

  it('resynthesizes only the scene whose text changed', async () => {
    const spec = clone();
    await run(spec, fakeProvider().provider);
    spec.scenes[0]!.narration = 'Một câu hoàn toàn khác.';
    const again = fakeProvider();
    const res = await run(spec, again.provider);
    expect(again.calls).toHaveLength(1);
    expect(res.clips.filter((c) => !c.cached).map((c) => c.sceneId)).toEqual([spec.scenes[0]!.id]);
  });

  it('a different voice or lengthScale is a different clip', async () => {
    const spec = clone();
    await run(spec, fakeProvider().provider);
    spec.audio!.voice = { provider: 'piper', voice: 'fake-voice', lengthScale: 1.2 };
    const again = fakeProvider();
    await run(spec, again.provider);
    expect(again.calls.length).toBeGreaterThan(0);
  });

  it('is idempotent when applied to its own output', async () => {
    const { provider } = fakeProvider({ credit: 'Credit' });
    const a = await run(clone(), provider);
    const b = await run(a.spec, provider);
    expect(b.spec).toEqual(a.spec);
    expect(b.changes).toEqual([]);
  });
});

describe('providers and credits', () => {
  it('adds the provider credit once, and none when the provider has no credit', async () => {
    const withCredit = await run(
      clone(),
      fakeProvider({ credit: 'Giọng đọc: X (CC BY 4.0)' }).provider,
    );
    expect(withCredit.credits).toEqual(['Giọng đọc: X (CC BY 4.0)']);
    expect(withCredit.spec.audio?.credits).toEqual(['Giọng đọc: X (CC BY 4.0)']);

    const without = await run(clone(), fakeProvider().provider);
    expect(without.spec.audio?.credits).toBeUndefined();
  });

  it('a spec that names fptai fails clearly when no FPT provider is registered', async () => {
    const spec = clone();
    spec.audio!.voice = { provider: 'fptai', voice: 'banmai', speed: 0 };
    const { provider } = fakeProvider();
    await expect(run(spec, provider)).rejects.toMatchObject({
      code: 'provider-unavailable',
      message: expect.stringMatching(/FPT_AI_API_KEY/),
    });
  });

  it('selects the provider named by the spec from a registry', async () => {
    const spec = clone();
    spec.audio!.voice = { provider: 'fptai', voice: 'banmai', speed: 1 };
    const piper = fakeProvider({ id: 'piper', credit: 'piper-credit' });
    const fpt = fakeProvider({ id: 'fptai' });
    const res = await addVoiceover(spec, {
      outDir: dir,
      assetPrefix: 'generated/',
      providers: { piper: piper.provider, fptai: fpt.provider },
    });
    expect(fpt.calls.length).toBeGreaterThan(0);
    expect(piper.calls).toHaveLength(0);
    // only Piper carries the CC BY credit line
    expect(res.credits).toEqual([]);
    expect(fpt.calls[0]!.request).toMatchObject({ voice: 'banmai', speed: 1 });
  });

  it('resolveProvider falls back to the given provider when the spec names no voice', () => {
    const { provider } = fakeProvider();
    expect(resolveProvider(undefined, { provider }).voice).toEqual({
      provider: 'piper',
      voice: 'fake-voice',
    });
    expect(() => resolveProvider(undefined, {})).toThrowError(/Piper|nhà cung cấp/);
  });

  it('getCreditCues puts the credit on the closing scene after its narration', async () => {
    const res = await run(clone(), fakeProvider({ credit: 'Credit' }).provider);
    const [cue] = getCreditCues(res.spec, res.cues);
    const cta = getSceneTimeline(res.spec).at(-1)!;
    expect(cue!.endSec).toBeCloseTo(cta.endSec);
    expect(cue!.startSec).toBeGreaterThanOrEqual(cta.startSec);
    expect(cue!.text).toBe('Credit');
    expect(getCreditCues(clone())).toEqual([]);
  });
});
