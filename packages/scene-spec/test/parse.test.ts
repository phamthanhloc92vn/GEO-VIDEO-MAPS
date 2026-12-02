import { describe, expect, it } from 'vitest';
import { exampleSpec, parseVideoSpec } from '../src/index.js';
import { cloneExample, errorsFor, minimalSpec } from './helpers.js';

describe('parseVideoSpec: example', () => {
  it('parses the bundled example', () => {
    const res = parseVideoSpec(cloneExample());
    expect(res.success).toBe(true);
  });

  it('exports exampleSpec with varied scene types', () => {
    const types = new Set(exampleSpec.scenes.map((s) => s.type));
    expect(exampleSpec.scenes.length).toBeGreaterThanOrEqual(6);
    expect(types.size).toBeGreaterThanOrEqual(6);
  });

  it('is located in Thu Duc (sanity check on coordinates)', () => {
    const [lng, lat] = exampleSpec.project.location;
    expect(lng).toBeGreaterThan(106.7);
    expect(lng).toBeLessThan(106.9);
    expect(lat).toBeGreaterThan(10.8);
    expect(lat).toBeLessThan(10.9);
  });
});

describe('parseVideoSpec: primitives', () => {
  it('rejects latitude out of range with a dotted path', () => {
    const spec = cloneExample();
    spec.scenes[0].target = [106.7, 95];
    const errors = errorsFor(spec);
    expect(errors.some((e) => e.path === 'scenes.0.target.1')).toBe(true);
  });

  it('rejects longitude out of range', () => {
    const spec = cloneExample();
    spec.project.location = [190, 10];
    expect(errorsFor(spec).some((e) => e.path === 'project.location.0')).toBe(true);
  });

  it('rejects a 3-element location', () => {
    const spec = cloneExample();
    spec.project.location = [106.7, 10.8, 5];
    expect(errorsFor(spec).some((e) => e.path.startsWith('project.location'))).toBe(true);
  });

  it('rejects invalid hex colors', () => {
    const spec = cloneExample();
    spec.brand.primaryColor = 'blue';
    expect(errorsFor(spec).some((e) => e.path === 'brand.primaryColor')).toBe(true);
  });

  it('accepts 3-digit hex colors', () => {
    const spec = cloneExample();
    spec.brand.primaryColor = '#abc';
    expect(parseVideoSpec(spec).success).toBe(true);
  });

  it('rejects an unclosed boundary ring', () => {
    const spec = cloneExample();
    spec.project.boundary[0].pop();
    spec.project.boundary[0].push([106.7, 10.8]);
    expect(errorsFor(spec).some((e) => e.path.startsWith('project.boundary'))).toBe(true);
  });
});

describe('parseVideoSpec: structure', () => {
  it('rejects an unknown scene type', () => {
    const spec = cloneExample();
    spec.scenes[2].type = 'hologram';
    const errors = errorsFor(spec);
    expect(errors.some((e) => e.path === 'scenes.2.type')).toBe(true);
  });

  it('rejects an empty scenes array', () => {
    expect(errorsFor(minimalSpec([])).some((e) => e.path === 'scenes')).toBe(true);
  });

  it('rejects scene duration out of range', () => {
    const spec = cloneExample();
    spec.scenes[0].durationSec = 0.1;
    expect(errorsFor(spec).some((e) => e.path === 'scenes.0.durationSec')).toBe(true);
  });

  it('rejects unknown keys (strict objects)', () => {
    const spec = cloneExample();
    spec.scenes[0].colour = 'red';
    expect(parseVideoSpec(spec).success).toBe(false);
  });

  it('rejects an invalid milestone date', () => {
    const spec = cloneExample();
    const idx = spec.scenes.findIndex((s: any) => s.type === 'progress_timeline');
    spec.scenes[idx].milestones[0].date = '01/03/2025';
    expect(errorsFor(spec).some((e) => e.path === `scenes.${idx}.milestones.0.date`)).toBe(true);
  });

  it('rejects connectivity without destinations', () => {
    const spec = cloneExample();
    const idx = spec.scenes.findIndex((s: any) => s.type === 'connectivity');
    spec.scenes[idx].destinations = [];
    expect(errorsFor(spec).some((e) => e.path === `scenes.${idx}.destinations`)).toBe(true);
  });

  it('accepts an optional destination route and rejects routes with fewer than 2 points', () => {
    const spec = cloneExample();
    const idx = spec.scenes.findIndex((s: any) => s.type === 'connectivity');
    const dest = spec.scenes[idx].destinations[0];
    expect(parseVideoSpec(spec).success).toBe(true);
    dest.route = [
      [106.7655, 10.8467],
      [106.77, 10.848],
      [106.7745, 10.8475],
    ];
    expect(parseVideoSpec(spec).success).toBe(true);
    dest.route = [[106.7655, 10.8467]];
    expect(errorsFor(spec).some((e) => e.path === `scenes.${idx}.destinations.0.route`)).toBe(true);
    dest.route = [
      [106.7655, 10.8467],
      [200, 10.8],
    ];
    expect(
      errorsFor(spec).some((e) => e.path.startsWith(`scenes.${idx}.destinations.0.route`)),
    ).toBe(true);
    dest.route = [
      [1, 2],
      [3, 4],
    ];
    dest.extra = 1;
    expect(errorsFor(spec).length).toBeGreaterThan(0);
  });

  it('returns a root-level error for non-object input', () => {
    const res = parseVideoSpec('nope');
    expect(res.success).toBe(false);
    if (!res.success) expect(res.errors[0]?.path).toBe('(root)');
  });
});

describe('parseVideoSpec: cross-field rules', () => {
  it('rejects duplicate scene ids', () => {
    const spec = cloneExample();
    spec.scenes[1].id = spec.scenes[0].id;
    expect(errorsFor(spec)).toContainEqual(
      expect.objectContaining({
        path: 'scenes.1.id',
        message: expect.stringContaining('Duplicate'),
      }),
    );
  });

  it('rejects a missing photo asset reference', () => {
    const spec = cloneExample();
    const idx = spec.scenes.findIndex((s: any) => s.type === 'photo_kenburns');
    spec.scenes[idx].assetIds.push('ghost');
    expect(errorsFor(spec).some((e) => e.path === `scenes.${idx}.assetIds.2`)).toBe(true);
  });

  it('rejects a missing floorplan asset reference', () => {
    const spec = cloneExample();
    const idx = spec.scenes.findIndex((s: any) => s.type === 'floorplan_reveal');
    spec.scenes[idx].assetId = 'ghost';
    expect(errorsFor(spec).some((e) => e.path === `scenes.${idx}.assetId`)).toBe(true);
  });

  it('rejects missing logo / voiceover / music references', () => {
    const spec = cloneExample();
    spec.brand.logoAssetId = 'x1';
    spec.audio.voiceoverAssetId = 'x2';
    spec.audio.musicAssetId = 'x3';
    const paths = errorsFor(spec).map((e) => e.path);
    expect(paths).toEqual(
      expect.arrayContaining(['brand.logoAssetId', 'audio.voiceoverAssetId', 'audio.musicAssetId']),
    );
  });

  it('rejects duplicate asset ids', () => {
    const spec = cloneExample();
    spec.assets[1].id = spec.assets[0].id;
    expect(errorsFor(spec).some((e) => e.path === 'assets.1.id')).toBe(true);
  });

  it('rejects unsorted camera keyframes', () => {
    const spec = cloneExample();
    spec.scenes[0].camera[1].at = 0.9;
    spec.scenes[0].camera[2].at = 0.5;
    expect(errorsFor(spec).some((e) => e.path === 'scenes.0.camera.2.at')).toBe(true);
  });

  it('accepts equal consecutive keyframe positions', () => {
    const spec = cloneExample();
    spec.scenes[0].camera[1].at = 1;
    expect(parseVideoSpec(spec).success).toBe(true);
  });

  it('rejects a transition as long as its scene', () => {
    const spec = cloneExample();
    spec.scenes[1].transition.durationSec = spec.scenes[1].durationSec;
    expect(errorsFor(spec).some((e) => e.path === 'scenes.1.transition.durationSec')).toBe(true);
  });

  it('rejects a transition longer than the previous scene', () => {
    const spec = minimalSpec([
      { id: 'a', type: 'globe_zoom_in', durationSec: 1, target: [106.7, 10.8] },
      {
        id: 'b',
        type: 'globe_zoom_in',
        durationSec: 5,
        target: [106.7, 10.8],
        transition: { type: 'fade', durationSec: 2 },
      },
    ]);
    expect(errorsFor(spec).some((e) => e.path === 'scenes.1.transition.durationSec')).toBe(true);
  });

  const s = (id: string, durationSec: number, transition?: object) => ({
    id,
    type: 'globe_zoom_in',
    durationSec,
    target: [106.7, 10.8],
    ...(transition ? { transition } : {}),
  });

  it('rejects a scene too short for incoming + outgoing transitions (3 scenes on screen)', () => {
    const spec = minimalSpec([
      s('a', 5),
      s('b', 3, { type: 'fade', durationSec: 1.5 }),
      s('c', 5, { type: 'fade', durationSec: 1.5 }),
    ]);
    expect(errorsFor(spec).some((e) => e.path === 'scenes.1.durationSec')).toBe(true);
  });

  it('allows short middle scene when one side is a hard cut ("none")', () => {
    const spec = minimalSpec([
      s('a', 5),
      s('b', 3, { type: 'none', durationSec: 2 }),
      s('c', 5, { type: 'fade', durationSec: 2 }),
    ]);
    expect(parseVideoSpec(spec).success).toBe(true);
  });
});

describe('parseVideoSpec: defaults', () => {
  it('applies meta, audio, asset and camera defaults', () => {
    const spec = minimalSpec([
      {
        id: 's1',
        type: 'globe_zoom_in',
        durationSec: 5,
        target: [106.7, 10.8],
        camera: [{ at: 0, center: [106.7, 10.8], zoom: 3 }],
      },
    ]);
    (spec as any).audio = {};
    const res = parseVideoSpec(spec);
    expect(res.success).toBe(true);
    if (!res.success) return;
    expect(res.data.meta).toMatchObject({ fps: 30, resolution: '1080p', language: 'vi' });
    expect(res.data.assets).toEqual([]);
    expect(res.data.audio?.musicVolume).toBe(0.3);
    const scene = res.data.scenes[0];
    if (scene?.type !== 'globe_zoom_in') throw new Error('unexpected type');
    expect(scene.camera?.[0]).toMatchObject({ bearing: 0, pitch: 0, easing: 'easeInOut' });
  });

  it('rejects unsupported fps', () => {
    const spec = cloneExample();
    spec.meta.fps = 31;
    expect(errorsFor(spec).some((e) => e.path === 'meta.fps')).toBe(true);
  });
});

describe('parseVideoSpec: voice-over fields (additive)', () => {
  it('accepts audio.voice, subtitles, pronunciations, credits', () => {
    const spec = cloneExample();
    spec.audio.voice = { provider: 'piper', voice: 'vi_VN-vais1000-medium', lengthScale: 1.1 };
    spec.audio.subtitles = false;
    spec.audio.pronunciations = { Sakura: 'Sa cu ra' };
    spec.audio.credits = ['Giọng đọc: Piper TTS'];
    const res = parseVideoSpec(spec);
    expect(res.success).toBe(true);
  });

  it('accepts the fptai provider with a speed in -3..3 and rejects unknown providers', () => {
    const ok = cloneExample();
    ok.audio.voice = { provider: 'fptai', voice: 'banmai', speed: -2 };
    expect(parseVideoSpec(ok).success).toBe(true);
    const bad = cloneExample();
    bad.audio.voice = { provider: 'azure', voice: 'x' };
    expect(errorsFor(bad).some((e) => e.path === 'audio.voice.provider')).toBe(true);
  });

  it('range-checks lengthScale and speed', () => {
    const a = cloneExample();
    a.audio.voice = { provider: 'piper', voice: 'v', lengthScale: 2.5 };
    expect(errorsFor(a).some((e) => e.path === 'audio.voice.lengthScale')).toBe(true);
    const b = cloneExample();
    b.audio.voice = { provider: 'fptai', voice: 'v', speed: 4 };
    expect(errorsFor(b).some((e) => e.path === 'audio.voice.speed')).toBe(true);
    const c = cloneExample();
    c.audio.voice = { provider: 'fptai', voice: 'v', speed: 1.5 };
    expect(errorsFor(c).some((e) => e.path === 'audio.voice.speed')).toBe(true);
  });

  it('accepts scene.narrationAudio that references an asset and fits the scene', () => {
    const spec = cloneExample();
    spec.assets.push({ id: 'vo-intro-globe', kind: 'audio', url: 'generated/vo.m4a' });
    spec.scenes[0].narrationAudio = { assetId: 'vo-intro-globe', offsetSec: 0.3, durationSec: 4 };
    expect(parseVideoSpec(spec).success).toBe(true);
  });

  it('rejects narrationAudio with a missing asset, bad numbers, or overrunning the scene', () => {
    const missing = cloneExample();
    missing.scenes[0].narrationAudio = { assetId: 'ghost', offsetSec: 0, durationSec: 1 };
    expect(errorsFor(missing).some((e) => e.path === 'scenes.0.narrationAudio.assetId')).toBe(true);

    const bad = cloneExample();
    bad.assets.push({ id: 'vo', kind: 'audio', url: 'generated/vo.m4a' });
    bad.scenes[0].narrationAudio = { assetId: 'vo', offsetSec: -1, durationSec: 0 };
    const paths = errorsFor(bad).map((e) => e.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        'scenes.0.narrationAudio.offsetSec',
        'scenes.0.narrationAudio.durationSec',
      ]),
    );

    const over = cloneExample();
    over.assets.push({ id: 'vo', kind: 'audio', url: 'generated/vo.m4a' });
    over.scenes[0].narrationAudio = { assetId: 'vo', offsetSec: 3, durationSec: 4 };
    expect(errorsFor(over).some((e) => e.path === 'scenes.0.narrationAudio.durationSec')).toBe(
      true,
    );
  });

  it('still supports the single global voiceoverAssetId track', () => {
    const spec = cloneExample();
    spec.assets.push({ id: 'vo-all', kind: 'audio', url: 'sample/vo.m4a' });
    spec.audio.voiceoverAssetId = 'vo-all';
    expect(parseVideoSpec(spec).success).toBe(true);
  });
});
