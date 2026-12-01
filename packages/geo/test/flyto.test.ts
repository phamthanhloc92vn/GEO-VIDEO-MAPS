import { describe, expect, it } from 'vitest';
import type { LngLat } from '@geovideo/scene-spec';
import { createFlyTo, haversineKm } from '../src/index.js';

const opts = { viewportWidth: 1080 };

describe('createFlyTo', () => {
  it('returns exact endpoints at t=0 and t=1', () => {
    const from = { center: [10, 20] as LngLat, zoom: 2 };
    const to = { center: [106.66, 10.762] as LngLat, zoom: 15 };
    const f = createFlyTo(from, to, opts);
    expect(f(0)).toEqual(from);
    expect(f(1)).toEqual(to);
    expect(f(-1)).toEqual(from);
    expect(f(2)).toEqual(to);
  });

  it('is continuous into the endpoint (t just below 1 is close to the target)', () => {
    const to = { center: [106.66, 10.762] as LngLat, zoom: 15 };
    const f = createFlyTo({ center: [10, 20], zoom: 2 }, to, opts);
    const near = f(1 - 1e-9);
    expect(near.zoom).toBeCloseTo(15, 4);
    expect(near.center[0]).toBeCloseTo(106.66, 3);
    expect(near.center[1]).toBeCloseTo(10.762, 3);
  });

  it('zooms out below both endpoints mid-path for long pans', () => {
    const f = createFlyTo(
      { center: [105.854, 21.028], zoom: 12 },
      { center: [106.66, 10.762], zoom: 12 },
      opts,
    );
    let min = Infinity;
    for (let i = 0; i <= 100; i++) min = Math.min(min, f(i / 100).zoom);
    expect(min).toBeLessThan(12 - 1);
  });

  it('does not dip for short pans between nearby points at the same zoom', () => {
    const f = createFlyTo(
      { center: [106.66, 10.762], zoom: 16 },
      { center: [106.661, 10.7625], zoom: 16 },
      opts,
    );
    for (let i = 0; i <= 20; i++) expect(f(i / 20).zoom).toBeGreaterThan(15);
  });

  it('keeps zoom monotonic when zooming into a point (globe -> project)', () => {
    const f = createFlyTo(
      { center: [60, 20], zoom: 1.5 },
      { center: [106.66, 10.762], zoom: 15 },
      opts,
    );
    // It may dip slightly at first (pan dominates) but must end up deeper than where it started.
    expect(f(0.9).zoom).toBeGreaterThan(f(0.5).zoom);
    expect(f(0.99).zoom).toBeGreaterThan(f(0.9).zoom);
  });

  it('handles pure zoom (same center) linearly in zoom with a fixed center', () => {
    const c: LngLat = [106.66, 10.762];
    const f = createFlyTo({ center: c, zoom: 4 }, { center: [c[0], c[1]], zoom: 14 }, opts);
    expect(f(0.5).zoom).toBeCloseTo(9, 9);
    expect(f(0.25).zoom).toBeCloseTo(6.5, 9);
    expect(f(0.5).center).toEqual(c);
    expect(f(1).zoom).toBe(14);
  });

  it('handles identical from/to (no motion)', () => {
    const s = { center: [1, 2] as LngLat, zoom: 5 };
    const f = createFlyTo(s, { center: [1, 2], zoom: 5 }, opts);
    expect(f(0.5)).toEqual(s);
  });

  it('handles pure pan at constant zoom (finite, centered on the path)', () => {
    const f = createFlyTo({ center: [0, 0], zoom: 10 }, { center: [0.5, 0], zoom: 10 }, opts);
    const mid = f(0.5);
    expect(Number.isFinite(mid.zoom)).toBe(true);
    expect(mid.center[0]).toBeCloseTo(0.25, 6);
    expect(mid.center[1]).toBeCloseTo(0, 9);
  });

  it('goes the short way across the antimeridian (170E -> -170)', () => {
    const f = createFlyTo({ center: [170, 0], zoom: 5 }, { center: [-170, 0], zoom: 5 }, opts);
    const mid = f(0.5).center;
    expect(Math.abs(mid[0])).toBeGreaterThan(175);
    for (let i = 0; i <= 20; i++) {
      const c = f(i / 20).center;
      expect(Math.abs(c[0])).toBeGreaterThan(169);
    }
  });

  it('path center stays between the endpoints for moderate pans', () => {
    const a: LngLat = [105.854, 21.028];
    const b: LngLat = [106.66, 10.762];
    const f = createFlyTo({ center: a, zoom: 8 }, { center: b, zoom: 8 }, opts);
    const total = haversineKm(a, b);
    let prev = 0;
    for (let i = 1; i <= 20; i++) {
      const d = haversineKm(a, f(i / 20).center);
      expect(d).toBeGreaterThanOrEqual(prev - 1e-6);
      expect(d).toBeLessThanOrEqual(total + 1e-6);
      prev = d;
    }
  });

  it('is deterministic', () => {
    const mk = () =>
      createFlyTo({ center: [10, 20], zoom: 2 }, { center: [106.66, 10.762], zoom: 15 }, opts);
    expect(mk()(0.37)).toEqual(mk()(0.37));
  });

  it('a larger rho makes a deeper zoom-out', () => {
    const from = { center: [105.854, 21.028] as LngLat, zoom: 12 };
    const to = { center: [106.66, 10.762] as LngLat, zoom: 12 };
    const lo = createFlyTo(from, to, { ...opts, rho: 0.5 })(0.5).zoom;
    const hi = createFlyTo(from, to, { ...opts, rho: 2 })(0.5).zoom;
    expect(hi).toBeLessThan(lo);
  });
});
