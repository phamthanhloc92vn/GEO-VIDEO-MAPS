import { describe, expect, it } from 'vitest';
import {
  exampleSpec,
  getSceneTimeline,
  getTotalDurationSec,
  resolveDimensions,
} from '@geovideo/scene-spec';
import type { VideoSpec } from '@geovideo/scene-spec';
import { calculateVideoMetadata, getSceneFrames, getTotalFrames } from '../src/metadata.js';

function withScenes(
  durations: Array<[number, 'none' | 'fade' | 'slide' | 'zoom', number]>,
): VideoSpec {
  return {
    ...exampleSpec,
    scenes: durations.map(([durationSec, type, tSec], i) => ({
      id: `s${i}`,
      type: 'price_cta' as const,
      durationSec,
      headline: 'x',
      transition: { type, durationSec: tSec },
    })),
  };
}

describe('calculateVideoMetadata', () => {
  it('derives fps, size and duration from the spec', () => {
    const m = calculateVideoMetadata(exampleSpec);
    const dims = resolveDimensions(exampleSpec.meta);
    expect(m.fps).toBe(exampleSpec.meta.fps);
    expect(m.width).toBe(dims.width);
    expect(m.height).toBe(dims.height);
    expect(m).toMatchObject({ width: 1920, height: 1080, fps: 30 });
  });

  it('total frames equal round(totalDurationSec * fps) and the timeline last endFrame', () => {
    const m = calculateVideoMetadata(exampleSpec);
    const timeline = getSceneTimeline(exampleSpec);
    expect(m.durationInFrames).toBe(timeline.at(-1)?.endFrame);
    expect(m.durationInFrames).toBe(
      Math.round(getTotalDurationSec(exampleSpec) * exampleSpec.meta.fps),
    );
    // 6+9+12+7+8+6+6+6 = 60 s minus 7 x 1 s overlaps = 53 s at 30 fps
    expect(m.durationInFrames).toBe(53 * 30);
  });

  it('rounds vertical sizes to integers', () => {
    const spec = { ...exampleSpec, meta: { ...exampleSpec.meta, aspectRatio: '9:16' as const } };
    expect(calculateVideoMetadata(spec)).toMatchObject({ width: 1080, height: 1920 });
  });
});

describe('getSceneFrames', () => {
  it('matches getSceneTimeline start/end frames for every scene', () => {
    const frames = getSceneFrames(exampleSpec);
    const timeline = getSceneTimeline(exampleSpec);
    expect(frames).toHaveLength(timeline.length);
    frames.forEach((f, i) => {
      expect(f.startFrame).toBe(timeline[i]?.startFrame);
      expect(f.endFrame).toBe(timeline[i]?.endFrame);
      expect(f.durationInFrames).toBe(f.endFrame - f.startFrame);
    });
  });

  it('reproduces TransitionSeries placement: from = prev.from + prev.duration - overlap', () => {
    const frames = getSceneFrames(exampleSpec);
    let from = 0;
    frames.forEach((f, i) => {
      if (i > 0)
        from =
          from + (frames[i - 1]?.durationInFrames ?? 0) - (f.transitionIn?.durationInFrames ?? 0);
      expect(from).toBe(f.startFrame);
    });
    const last = frames.at(-1);
    expect(from + (last?.durationInFrames ?? 0)).toBe(getTotalFrames(exampleSpec));
  });

  it('first scene never has a transition; example transitions overlap 1 s = 30 frames', () => {
    const frames = getSceneFrames(exampleSpec);
    expect(frames[0]?.transitionIn).toBeNull();
    for (const f of frames.slice(1)) expect(f.transitionIn?.durationInFrames).toBe(30);
    expect(frames.map((f) => f.transitionIn?.type ?? null)).toEqual([
      null,
      'fade',
      'slide',
      'fade',
      'zoom',
      'fade',
      'slide',
      'fade',
    ]);
  });

  it('hard cuts and absent transitions do not overlap', () => {
    const spec = withScenes([
      [2, 'fade', 1],
      [2, 'none', 1],
      [2, 'fade', 0],
    ]);
    const frames = getSceneFrames(spec);
    expect(frames.map((f) => f.transitionIn)).toEqual([null, null, null]);
    expect(getTotalFrames(spec)).toBe(6 * 30);
  });

  it('stays consistent with the timeline for fractional durations', () => {
    const spec = withScenes([
      [1.7, 'fade', 0.4],
      [2.3, 'slide', 0.55],
      [3.1, 'zoom', 0.35],
    ]);
    const timeline = getSceneTimeline(spec);
    const frames = getSceneFrames(spec);
    expect(getTotalFrames(spec)).toBe(timeline.at(-1)?.endFrame);
    frames.forEach((f, i) => expect(f.endFrame).toBe(timeline[i]?.endFrame));
  });
});
