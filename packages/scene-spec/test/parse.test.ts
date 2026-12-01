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
