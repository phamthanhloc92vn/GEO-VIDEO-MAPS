import { describe, expect, it } from 'vitest';
import {
  getSceneTimeline,
  getTotalDurationSec,
  parseVideoSpec,
  resolveDimensions,
  videoSpecJsonSchema,
  exampleSpec,
} from '../src/index.js';
import { minimalSpec } from './helpers.js';

const scene = (id: string, durationSec: number, transition?: object) => ({
  id,
  type: 'globe_zoom_in',
  durationSec,
  target: [106.7, 10.8],
  ...(transition ? { transition } : {}),
});

function parse(scenes: unknown[], fps?: number) {
  const input: any = minimalSpec(scenes);
  if (fps) input.meta.fps = fps;
  const res = parseVideoSpec(input);
  if (!res.success) throw new Error(JSON.stringify(res.errors));
  return res.data;
}

describe('resolveDimensions', () => {
  it.each([
    ['16:9', '720p', 1280, 720],
    ['16:9', '1080p', 1920, 1080],
    ['16:9', '4k', 3840, 2160],
    ['9:16', '720p', 720, 1280],
    ['9:16', '1080p', 1080, 1920],
    ['9:16', '4k', 2160, 3840],
    ['1:1', '720p', 720, 720],
    ['1:1', '1080p', 1080, 1080],
    ['1:1', '4k', 2160, 2160],
  ] as const)('%s @ %s => %ix%i', (aspectRatio, resolution, width, height) => {
    expect(resolveDimensions({ aspectRatio, resolution })).toEqual({ width, height });
  });
});

describe('timeline', () => {
  it('sums durations without transitions', () => {
    const spec = parse([scene('a', 5), scene('b', 3)]);
    expect(getTotalDurationSec(spec)).toBe(8);
  });

  it('subtracts transition overlap with the previous scene', () => {
    const spec = parse([
      scene('a', 5),
      scene('b', 4, { type: 'fade', durationSec: 1 }),
      scene('c', 3, { type: 'slide', durationSec: 0.5 }),
    ]);
    expect(getTotalDurationSec(spec)).toBeCloseTo(5 + 4 + 3 - 1 - 0.5);
    const [a, b, c] = getSceneTimeline(spec);
    expect(a).toMatchObject({ startSec: 0, endSec: 5 });
    expect(b).toMatchObject({ startSec: 4, endSec: 8 });
    expect(c).toMatchObject({ startSec: 7.5, endSec: 10.5 });
  });

  it('ignores the first scene transition and treats "none" as a cut', () => {
    const spec = parse([
      scene('a', 5, { type: 'fade', durationSec: 2 }),
      scene('b', 5, { type: 'none', durationSec: 1 }),
    ]);
    expect(getTotalDurationSec(spec)).toBe(10);
  });

  it('computes frame boundaries from fps', () => {
    const spec = parse([scene('a', 5), scene('b', 4, { type: 'fade', durationSec: 1 })], 30);
    const [a, b] = getSceneTimeline(spec);
    expect(a).toMatchObject({ startFrame: 0, endFrame: 150 });
    expect(b).toMatchObject({ startFrame: 120, endFrame: 240 });
  });

  it('respects other frame rates and rounds fractional frames', () => {
    const spec = parse([scene('a', 1.5)], 25);
    expect(getSceneTimeline(spec)[0]).toMatchObject({ startFrame: 0, endFrame: 38 });
    const spec24 = parse([scene('a', 2)], 24);
    expect(getSceneTimeline(spec24)[0]?.endFrame).toBe(48);
  });

  it('works on the example spec', () => {
    const timeline = getSceneTimeline(exampleSpec);
    expect(timeline).toHaveLength(exampleSpec.scenes.length);
    const last = timeline.at(-1)!;
    expect(last.endSec).toBeCloseTo(getTotalDurationSec(exampleSpec));
    expect(last.endFrame).toBe(Math.round(last.endSec * exampleSpec.meta.fps));
    for (let i = 1; i < timeline.length; i++) {
      expect(timeline[i]!.startSec).toBeGreaterThanOrEqual(timeline[i - 1]!.startSec);
    }
  });
});

describe('videoSpecJsonSchema', () => {
  const json = JSON.stringify(videoSpecJsonSchema);

  it('is an object schema with required top-level fields', () => {
    expect(videoSpecJsonSchema.type).toBe('object');
    expect(videoSpecJsonSchema.required).toEqual(
      expect.arrayContaining(['version', 'meta', 'scenes']),
    );
  });

  it('describes the optional destination route', () => {
    expect(json).toContain('"route"');
  });

  it('describes the voice-over fields (narrationAudio, audio.voice, subtitles, pronunciations, credits)', () => {
    for (const key of [
      'narrationAudio',
      'offsetSec',
      'voice',
      'lengthScale',
      'speed',
      'subtitles',
      'pronunciations',
      'credits',
    ]) {
      expect(json).toContain(`"${key}"`);
    }
    expect(json).toContain('"piper"');
    expect(json).toContain('"fptai"');
  });

  it('keeps every voice-over field optional (older specs stay valid)', () => {
    const props = (videoSpecJsonSchema as any).properties.audio.properties;
    const required: string[] = (videoSpecJsonSchema as any).properties.audio.required ?? [];
    for (const key of ['voice', 'subtitles', 'pronunciations', 'credits', 'voiceoverAssetId']) {
      expect(props[key]).toBeDefined();
      expect(required).not.toContain(key);
    }
  });

  it.each([
    'globe_zoom_in',
    'location_highlight',
    'connectivity',
    'amenities_grid',
    'photo_kenburns',
    'floorplan_reveal',
    'price_cta',
    'progress_timeline',
  ])('contains scene type %s', (type) => {
    expect(json).toContain(`"${type}"`);
  });
});
