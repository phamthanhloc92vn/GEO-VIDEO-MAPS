import { describe, expect, it } from 'vitest';
import { CameraKeyframeSchema } from '@geovideo/scene-spec';
import type { CameraKeyframe } from '@geovideo/scene-spec';
import { defaultGlobeZoomKeyframes, sampleCamera } from '../src/index.js';

function kf(partial: Partial<CameraKeyframe> & { at: number }): CameraKeyframe {
  return CameraKeyframeSchema.parse({ center: [0, 0], zoom: 5, ...partial });
}

describe('sampleCamera', () => {
  const a = kf({ at: 0.1, center: [100, 10], zoom: 4, bearing: 10, pitch: 0 });
  const b = kf({ at: 0.6, center: [110, 20], zoom: 12, bearing: 50, pitch: 40, easing: 'linear' });
  const c = kf({ at: 1, center: [112, 22], zoom: 14, bearing: 50, pitch: 60, easing: 'easeInOut' });

  it('returns keyframe values at keyframe positions', () => {
    expect(sampleCamera([a, b, c], 0.1)).toEqual({
      center: [100, 10],
      zoom: 4,
      bearing: 10,
      pitch: 0,
    });
    expect(sampleCamera([a, b, c], 0.6)).toEqual({
      center: [110, 20],
      zoom: 12,
      bearing: 50,
      pitch: 40,
    });
    expect(sampleCamera([a, b, c], 1)).toEqual({
      center: [112, 22],
      zoom: 14,
      bearing: 50,
      pitch: 60,
    });
  });

  it('clamps outside the keyframe range', () => {
    expect(sampleCamera([a, b, c], 0)).toEqual(sampleCamera([a, b, c], 0.1));
    expect(sampleCamera([a, b, c], -3)).toEqual(sampleCamera([a, b, c], 0.1));
    expect(sampleCamera([a, b], 1)).toEqual(sampleCamera([a, b], 0.6));
    expect(sampleCamera([a, b], 9)).toEqual(sampleCamera([a, b], 0.6));
  });

  it('is constant for a single keyframe', () => {
    const only = kf({ at: 0.4, center: [5, 6], zoom: 7, bearing: 8, pitch: 9 });
    for (const t of [0, 0.4, 1]) {
      expect(sampleCamera([only], t)).toEqual({ center: [5, 6], zoom: 7, bearing: 8, pitch: 9 });
    }
  });

  it('throws on empty keyframes', () => {
    expect(() => sampleCamera([], 0.5)).toThrow();
  });

  it('interpolates linearly with the destination keyframe easing', () => {
    const s = sampleCamera([a, b], 0.35); // u = 0.5, linear
    expect(s.zoom).toBeCloseTo(8, 9);
    expect(s.bearing).toBeCloseTo(30, 9);
    expect(s.pitch).toBeCloseTo(20, 9);
  });

  it('applies easing of the destination keyframe', () => {
    const from = kf({ at: 0, zoom: 0 });
    const eased = kf({ at: 1, zoom: 10, easing: 'easeIn' });
    expect(sampleCamera([from, eased], 0.5).zoom).toBeCloseTo(10 * 0.125, 9);
    const out = kf({ at: 1, zoom: 10, easing: 'easeOut' });
    expect(sampleCamera([from, out], 0.5).zoom).toBeCloseTo(10 * 0.875, 9);
  });

  it('lerps center in Mercator space, not raw degrees', () => {
    const from = kf({ at: 0, center: [0, 0], easing: 'linear' });
    const to = kf({ at: 1, center: [0, 60], easing: 'linear' });
    const mid = sampleCamera([from, to], 0.5).center;
    expect(mid[1]).toBeGreaterThan(30); // Mercator midpoint is poleward of the arithmetic mean
    expect(mid[1]).toBeCloseTo(35.26, 1);
  });

  it('jumps to the later keyframe when `at` is equal', () => {
    const k1 = kf({ at: 0, zoom: 2 });
    const k2 = kf({ at: 0.5, zoom: 6 });
    const k3 = kf({ at: 0.5, zoom: 10, easing: 'linear' });
    const k4 = kf({ at: 1, zoom: 20, easing: 'linear' });
    expect(sampleCamera([k1, k2, k3, k4], 0.5).zoom).toBe(10);
    expect(sampleCamera([k1, k2, k3, k4], 0.4999).zoom).toBeLessThan(6);
    expect(sampleCamera([k1, k2, k3, k4], 0.75).zoom).toBeCloseTo(15, 9);
  });

  it('takes the shortest way for bearing (170 -> -170 passes through 180)', () => {
    const from = kf({ at: 0, bearing: 170, easing: 'linear' });
    const to = kf({ at: 1, bearing: -170, easing: 'linear' });
    const mid = sampleCamera([from, to], 0.5).bearing;
    expect(Math.abs(mid)).toBeCloseTo(180, 9);
    const q = sampleCamera([from, to], 0.75).bearing;
    expect(q).toBeCloseTo(-175, 9);
    for (let i = 0; i <= 20; i++) {
      expect(Math.abs(sampleCamera([from, to], i / 20).bearing)).toBeGreaterThanOrEqual(170 - 1e-9);
    }
  });

  it('takes the shortest way for longitude across the antimeridian', () => {
    const from = kf({ at: 0, center: [170, 0], easing: 'linear' });
    const to = kf({ at: 1, center: [-170, 0], easing: 'linear' });
    const mid = sampleCamera([from, to], 0.5).center;
    expect(Math.abs(mid[0])).toBeCloseTo(180, 6);
  });

  it('flyTo segments dip in zoom for long pans and hit the endpoints', () => {
    const from = kf({ at: 0, center: [105.854, 21.028], zoom: 12 });
    const to = kf({ at: 1, center: [106.66, 10.762], zoom: 12, easing: 'flyTo', pitch: 30 });
    let min = Infinity;
    for (let i = 0; i <= 50; i++) min = Math.min(min, sampleCamera([from, to], i / 50).zoom);
    expect(min).toBeLessThan(11);
    expect(sampleCamera([from, to], 0).zoom).toBe(12);
    const end = sampleCamera([from, to], 1);
    expect(end.center).toEqual([106.66, 10.762]);
    expect(end.pitch).toBe(30);
  });

  it('flyTo applies easeInOut progress to bearing/pitch as well', () => {
    const from = kf({ at: 0, center: [0, 0], zoom: 5 });
    const to = kf({ at: 1, center: [0, 0], zoom: 5, easing: 'flyTo', pitch: 40, bearing: 20 });
    const s = sampleCamera([from, to], 0.25);
    const p = 4 * 0.25 ** 3;
    expect(s.pitch).toBeCloseTo(40 * p, 9);
    expect(s.bearing).toBeCloseTo(20 * p, 9);
  });

  it('is deterministic for arbitrary seeks', () => {
    const ks = [a, b, c];
    const s1 = sampleCamera(ks, 0.7321);
    sampleCamera(ks, 0.2);
    const s2 = sampleCamera(ks, 0.7321);
    expect(s1).toEqual(s2);
  });
});

describe('defaultGlobeZoomKeyframes', () => {
  const target: [number, number] = [106.66, 10.762];

  it('validates against CameraKeyframeSchema and is sorted', () => {
    const ks = defaultGlobeZoomKeyframes(target);
    for (const k of ks) expect(() => CameraKeyframeSchema.parse(k)).not.toThrow();
    for (let i = 1; i < ks.length; i++) {
      expect((ks[i] as CameraKeyframe).at).toBeGreaterThanOrEqual((ks[i - 1] as CameraKeyframe).at);
    }
    expect(ks[0]?.at).toBe(0);
    expect(ks[ks.length - 1]?.at).toBe(1);
  });

  it('starts on a far-out globe view and ends on the target', () => {
    const ks = defaultGlobeZoomKeyframes(target);
    const start = sampleCamera(ks, 0);
    const end = sampleCamera(ks, 1);
    expect(start.zoom).toBeCloseTo(1.5, 9);
    expect(start.center).not.toEqual(target);
    expect(end.center).toEqual(target);
    expect(end.zoom).toBe(15);
    expect(end.pitch).toBe(45);
    expect(end.bearing).toBe(-20);
  });

  it('stays valid near the antimeridian/poles and honors options', () => {
    const ks = defaultGlobeZoomKeyframes([-179, 80], {
      endZoom: 12,
      endPitch: 60,
      startOffset: [-10, 30],
    });
    for (const k of ks) expect(() => CameraKeyframeSchema.parse(k)).not.toThrow();
    expect(sampleCamera(ks, 1).zoom).toBe(12);
    expect(sampleCamera(ks, 1).pitch).toBe(60);
  });

  it('produces finite, in-range samples along the whole path', () => {
    const ks = defaultGlobeZoomKeyframes(target);
    for (let i = 0; i <= 100; i++) {
      const s = sampleCamera(ks, i / 100);
      expect(
        Number.isFinite(s.zoom) && Number.isFinite(s.center[0]) && Number.isFinite(s.center[1]),
      ).toBe(true);
      expect(s.zoom).toBeGreaterThanOrEqual(0);
      expect(s.zoom).toBeLessThanOrEqual(22);
      expect(s.pitch).toBeGreaterThanOrEqual(0);
      expect(s.pitch).toBeLessThanOrEqual(85);
    }
  });
});
