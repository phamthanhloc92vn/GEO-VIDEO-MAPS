import { describe, expect, it } from 'vitest';
import { haversineKm, lngLatToWorld } from '@geovideo/geo';
import type { LngLat } from '@geovideo/scene-spec';
import {
  averageOverLookahead,
  clamp01,
  getFitCenter,
  getFitZoom,
  projectGroundPoint,
  smoothMin,
} from '../src/camera-fit.js';

const C: LngLat = [106.7655, 10.8467];

describe('clamp01 / smoothMin / averageOverLookahead', () => {
  it('clamps', () => {
    expect(clamp01(-1)).toBe(0);
    expect(clamp01(0.3)).toBe(0.3);
    expect(clamp01(9)).toBe(1);
  });

  it('smoothMin never exceeds min and equals it when far apart', () => {
    for (const [a, b] of [
      [1, 1],
      [1, 1.2],
      [1.3, 1],
      [5, 1],
      [0, 0.4],
    ] as const) {
      expect(smoothMin(a, b, 0.8)).toBeLessThanOrEqual(Math.min(a, b) + 1e-12);
    }
    expect(smoothMin(5, 1, 0.8)).toBe(1);
    expect(smoothMin(1, 1, 0.8)).toBeCloseTo(1 - 0.2, 10);
  });

  it('averages the samples over the lookahead window, clamped to the last frame', () => {
    const calls: number[] = [];
    const avg = averageOverLookahead(
      8,
      10,
      (f) => {
        calls.push(f);
        return f;
      },
      6,
      2,
    );
    expect(calls).toEqual([8, 10, 10, 10]);
    expect(avg).toBe(9.5);
  });
});

describe('projectGroundPoint', () => {
  it('is the identity for a flat camera and 0 at the center', () => {
    expect(projectGroundPoint(120, -80, 0, 1080)).toEqual({ x: 120, y: -80 });
    expect(projectGroundPoint(0, 0, 40, 1080)).toEqual({ x: 0, y: 0 });
  });

  it('compresses the far side and magnifies the near side when pitched', () => {
    const far = projectGroundPoint(100, 300, 40, 1080)!;
    const near = projectGroundPoint(100, -300, 40, 1080)!;
    expect(far.x).toBeLessThan(100);
    expect(near.x).toBeGreaterThan(100);
    expect(far.y).toBeGreaterThan(0);
    expect(near.y).toBeLessThan(0);
    expect(Math.abs(far.y)).toBeLessThan(300 * Math.cos((40 * Math.PI) / 180));
  });

  it('rejects points behind the camera', () => {
    expect(projectGroundPoint(0, -5000, 60, 1080)).toBeNull();
  });
});

describe('getFitCenter', () => {
  it('is the midpoint of the box for north-up and for a point pair', () => {
    const a: LngLat = [106.7, 10.8];
    const b: LngLat = [106.8, 10.9];
    const c = getFitCenter([a, b], 0);
    expect(c[0]).toBeCloseTo(106.75, 6);
    // Mercator midpoint (slightly north of the arithmetic mean? no: south, mercator stretches north)
    expect(c[1]).toBeGreaterThan(10.8);
    expect(c[1]).toBeLessThan(10.9);
    expect(getFitCenter([a], 17)[0]).toBeCloseTo(a[0], 9);
  });

  it('centers the rotated box: a symmetric set keeps its center at any bearing', () => {
    const pts: LngLat[] = [
      [C[0] - 0.02, C[1]],
      [C[0] + 0.02, C[1]],
      [C[0], C[1] - 0.02],
      [C[0], C[1] + 0.02],
    ];
    for (const b of [0, 30, 77]) {
      expect(haversineKm(getFitCenter(pts, b), C)).toBeLessThan(0.01);
    }
  });

  it('throws on an empty list', () => {
    expect(() => getFitCenter([], 0)).toThrow();
  });
});

describe('getFitZoom', () => {
  const view = (extra: object = {}) => ({
    center: C,
    bearing: 0,
    pitch: 0,
    width: 1920,
    height: 1080,
    padding: 0,
    ...extra,
  });

  it('matches the flat-map math for pitch 0 (width-limited)', () => {
    // two points 0.1 deg of longitude apart, centered
    const pts: LngLat[] = [
      [C[0] - 0.05, C[1]],
      [C[0] + 0.05, C[1]],
    ];
    const z = getFitZoom(pts, view());
    const span = lngLatToWorld([C[0] + 0.05, C[1]], 0).x - lngLatToWorld([C[0] - 0.05, C[1]], 0).x;
    expect(z).toBeCloseTo(Math.log2(1920 / span), 6);
  });

  it('padding lowers the zoom and pitch changes the fit', () => {
    const pts: LngLat[] = [
      [C[0], C[1] - 0.03],
      [C[0], C[1] + 0.03],
    ];
    const flat = getFitZoom(pts, view());
    expect(getFitZoom(pts, view({ padding: 100 }))).toBeLessThan(flat);
    expect(getFitZoom(pts, view({ pitch: 50 }))).not.toBeCloseTo(flat, 2);
  });

  it('accounts for the bearing (a north-south pair is wide when rotated 90 degrees)', () => {
    const pts: LngLat[] = [
      [C[0], C[1] - 0.04],
      [C[0], C[1] + 0.04],
    ];
    const north = getFitZoom(pts, view({ bearing: 0 }));
    const east = getFitZoom(pts, view({ bearing: 90 }));
    expect(east).toBeGreaterThan(north); // 1920 wide vs 1080 tall: fits at a higher zoom sideways
  });

  it('returns maxZoom for a single point and caps at maxZoom', () => {
    expect(getFitZoom([C], view())).toBe(22);
    expect(getFitZoom([C], view({ maxZoom: 16 }))).toBe(16);
  });

  it('the points sit exactly on the limit at the returned zoom', () => {
    const pts: LngLat[] = [
      [C[0] - 0.04, C[1] + 0.01],
      [C[0] + 0.03, C[1] - 0.02],
    ];
    const cam = view({ pitch: 40, bearing: 20, padding: 80 });
    const z = getFitZoom(pts, cam);
    const c = lngLatToWorld(C, 0);
    const b = (20 * Math.PI) / 180;
    let worst = 0;
    for (const p of pts) {
      const w = lngLatToWorld(p, 0);
      const s = 2 ** z;
      const dx = (w.x - c.x) * s;
      const dy = (w.y - c.y) * s;
      const q = projectGroundPoint(
        dx * Math.cos(b) + dy * Math.sin(b),
        -(-dx * Math.sin(b) + dy * Math.cos(b)),
        40,
        1080,
      )!;
      worst = Math.max(worst, Math.abs(q.x) / (960 - 80), Math.abs(q.y) / (540 - 80));
    }
    expect(worst).toBeCloseTo(1, 4);
  });
});
