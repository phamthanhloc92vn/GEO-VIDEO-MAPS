import { describe, expect, it } from 'vitest';
import type { LngLat } from '@geovideo/scene-spec';
import {
  bbox,
  bearingDeg,
  circlePolygon,
  destinationPoint,
  fitBounds,
  haversineKm,
  lngLatToScreen,
} from '../src/index.js';

const HCMC: LngLat = [106.66, 10.762];
const HANOI: LngLat = [105.854, 21.028];

describe('distance', () => {
  it('haversine HCMC <-> Hanoi is about 1145 km (great-circle, R=6371.0088)', () => {
    expect(Math.abs(haversineKm(HCMC, HANOI) - 1145)).toBeLessThan(5);
    expect(haversineKm(HCMC, HANOI)).toBeCloseTo(haversineKm(HANOI, HCMC), 9);
    expect(haversineKm(HCMC, HCMC)).toBe(0);
  });

  it('haversine across the antimeridian is short', () => {
    expect(haversineKm([179.5, 0], [-179.5, 0])).toBeCloseTo(111.19, 1);
  });

  it('bearing is 0 north, 90 east, and in [0, 360)', () => {
    expect(bearingDeg([0, 0], [0, 10])).toBeCloseTo(0, 9);
    expect(bearingDeg([0, 0], [10, 0])).toBeCloseTo(90, 9);
    expect(bearingDeg([0, 0], [0, -10])).toBeCloseTo(180, 9);
    expect(bearingDeg([0, 0], [-10, 0])).toBeCloseTo(270, 9);
    const b = bearingDeg(HCMC, HANOI);
    expect(b).toBeGreaterThan(340);
    expect(b).toBeLessThan(360);
  });

  it('destinationPoint inverts haversine and bearing', () => {
    const d = haversineKm(HCMC, HANOI);
    const b = bearingDeg(HCMC, HANOI);
    const p = destinationPoint(HCMC, d, b);
    expect(p[0]).toBeCloseTo(HANOI[0], 6);
    expect(p[1]).toBeCloseTo(HANOI[1], 6);
  });

  it('destinationPoint wraps across the antimeridian', () => {
    const p = destinationPoint([179.9, 0], 50, 90);
    expect(p[0]).toBeLessThan(0);
    expect(p[0]).toBeGreaterThan(-180);
    expect(haversineKm([179.9, 0], p)).toBeCloseTo(50, 6);
  });

  it('circlePolygon is closed with the correct radius at each vertex', () => {
    const ring = circlePolygon(HCMC, 3);
    expect(ring).toHaveLength(65);
    expect(ring[0]).toEqual(ring[64]);
    for (const v of ring) expect(haversineKm(HCMC, v)).toBeCloseTo(3, 6);
  });

  it('circlePolygon honors steps and starts due north', () => {
    const ring = circlePolygon([0, 0], 10, 8);
    expect(ring).toHaveLength(9);
    expect(ring[0]?.[0]).toBeCloseTo(0, 9);
    expect(ring[0]?.[1]).toBeGreaterThan(0);
    expect(ring[2]?.[0]).toBeGreaterThan(0); // 90 deg: east
  });

  it('bbox computes extents and rejects empty input', () => {
    expect(bbox([HCMC, HANOI])).toEqual({
      west: 105.854,
      south: 10.762,
      east: 106.66,
      north: 21.028,
    });
    expect(() => bbox([])).toThrow();
  });

  it('fitBounds contains all points in the viewport with padding', () => {
    const points: LngLat[] = [HCMC, [106.7, 10.9], [106.55, 10.7], [106.8, 10.85]];
    const vp = { width: 1080, height: 1920 };
    const pad = 80;
    const { center, zoom } = fitBounds(bbox(points), vp, pad);
    for (const p of points) {
      const s = lngLatToScreen(p, { center, zoom }, vp);
      expect(s.x).toBeGreaterThanOrEqual(pad - 1e-6);
      expect(s.x).toBeLessThanOrEqual(vp.width - pad + 1e-6);
      expect(s.y).toBeGreaterThanOrEqual(pad - 1e-6);
      expect(s.y).toBeLessThanOrEqual(vp.height - pad + 1e-6);
    }
  });

  it('fitBounds is tight on the limiting axis', () => {
    const vp = { width: 1000, height: 1000 };
    const box = { west: 100, south: -1, east: 110, north: 1 };
    const { center, zoom } = fitBounds(box, vp, 0);
    const w = lngLatToScreen([110, 0], { center, zoom }, vp);
    const e = lngLatToScreen([100, 0], { center, zoom }, vp);
    expect(w.x).toBeCloseTo(1000, 6);
    expect(e.x).toBeCloseTo(0, 6);
  });

  it('fitBounds uses the Mercator midpoint for the center', () => {
    const { center } = fitBounds(
      { west: 0, south: 0, east: 10, north: 60 },
      { width: 800, height: 800 },
      0,
    );
    expect(center[1]).toBeGreaterThan(30); // Mercator midpoint is north of the arithmetic mean
    expect(center[0]).toBeCloseTo(5, 9);
  });

  it('fitBounds clamps degenerate boxes to maxZoom', () => {
    const r = fitBounds(
      { west: 106, south: 10, east: 106, north: 10 },
      { width: 500, height: 500 },
      20,
    );
    expect(r.zoom).toBe(22);
    expect(r.center[0]).toBeCloseTo(106, 9);
    expect(
      fitBounds({ west: 106, south: 10, east: 106, north: 10 }, { width: 500, height: 500 }, 0, {
        maxZoom: 16,
      }).zoom,
    ).toBe(16);
  });
});
