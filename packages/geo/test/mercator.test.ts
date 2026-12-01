import { describe, expect, it } from 'vitest';
import type { LngLat } from '@geovideo/scene-spec';
import {
  lngLatToScreen,
  lngLatToWorld,
  metersPerPixel,
  screenToLngLat,
  shortestLngDelta,
  worldToLngLat,
  wrapLng,
} from '../src/index.js';

const viewport = { width: 1080, height: 1920 };

describe('mercator', () => {
  it('maps [0,0] at zoom 0 to the center of a 512 world', () => {
    const p = lngLatToWorld([0, 0], 0);
    expect(p.x).toBeCloseTo(256, 9);
    expect(p.y).toBeCloseTo(256, 9);
  });

  it('respects tileSize and zoom', () => {
    const p = lngLatToWorld([0, 0], 2, 256);
    expect(p.x).toBeCloseTo(512, 9);
    expect(p.y).toBeCloseTo(512, 9);
    expect(lngLatToWorld([-180, 0], 3).x).toBe(0);
  });

  it('round-trips lngLat -> world -> lngLat', () => {
    for (const pt of [
      [106.66, 10.762],
      [-122.4, 37.8],
      [0, 0],
      [179.9, -60],
      [-33.3, 84],
    ] as LngLat[]) {
      for (const z of [0, 5.5, 15, 22]) {
        const back = worldToLngLat(lngLatToWorld(pt, z), z);
        expect(back[0]).toBeCloseTo(pt[0], 9);
        expect(back[1]).toBeCloseTo(pt[1], 9);
      }
    }
  });

  it('clamps latitude to +-85.051129', () => {
    const top = lngLatToWorld([0, 90], 0);
    expect(top.y).toBeCloseTo(0, 4);
    const [, lat] = worldToLngLat(lngLatToWorld([0, -90], 4), 4);
    expect(lat).toBeCloseTo(-85.051129, 6);
  });

  it('computes metersPerPixel', () => {
    expect(metersPerPixel(0, 0)).toBeCloseTo(78271.517, 2);
    expect(metersPerPixel(0, 1)).toBeCloseTo(78271.517 / 2, 2);
    expect(metersPerPixel(60, 0)).toBeCloseTo(78271.517 / 2, 2);
    expect(metersPerPixel(0, 0, 256)).toBeCloseTo(156543.034, 2);
  });

  it('wraps longitudes', () => {
    expect(wrapLng(190)).toBeCloseTo(-170, 9);
    expect(wrapLng(-190)).toBeCloseTo(170, 9);
    expect(wrapLng(720 + 10)).toBeCloseTo(10, 9);
    expect(wrapLng(106.66)).toBe(106.66);
    expect(wrapLng(180)).toBe(180);
  });

  it('computes the shortest longitude delta across the antimeridian', () => {
    expect(shortestLngDelta(170, -170)).toBeCloseTo(20, 9);
    expect(shortestLngDelta(-170, 170)).toBeCloseTo(-20, 9);
    expect(shortestLngDelta(10, 50)).toBeCloseTo(40, 9);
    expect(shortestLngDelta(50, 10)).toBeCloseTo(-40, 9);
  });

  it('places the camera center at the viewport center', () => {
    const c: LngLat = [106.66, 10.762];
    const s = lngLatToScreen(c, { center: c, zoom: 12, bearing: 33 }, viewport);
    expect(s.x).toBeCloseTo(540, 9);
    expect(s.y).toBeCloseTo(960, 9);
  });

  it('uses y-down screen coordinates (north is up, east is right at bearing 0)', () => {
    const cam = { center: [0, 0] as LngLat, zoom: 10 };
    const north = lngLatToScreen([0, 0.01], cam, viewport);
    const east = lngLatToScreen([0.01, 0], cam, viewport);
    expect(north.y).toBeLessThan(960);
    expect(north.x).toBeCloseTo(540, 6);
    expect(east.x).toBeGreaterThan(540);
    expect(east.y).toBeCloseTo(960, 6);
  });

  it('rotates clockwise with bearing (bearing 90 puts east at the top)', () => {
    const cam = { center: [0, 0] as LngLat, zoom: 10, bearing: 90 };
    const east = lngLatToScreen([0.01, 0], cam, viewport);
    expect(east.x).toBeCloseTo(540, 6);
    expect(east.y).toBeLessThan(960);
    const north = lngLatToScreen([0, 0.01], cam, viewport);
    expect(north.x).toBeLessThan(540);
  });

  it('round-trips lngLat -> screen -> lngLat with bearing', () => {
    const cam = { center: [106.7, 10.78] as LngLat, zoom: 13.3, bearing: 47 };
    for (const pt of [
      [106.66, 10.762],
      [106.75, 10.8],
      [106.7, 10.78],
    ] as LngLat[]) {
      const back = screenToLngLat(lngLatToScreen(pt, cam, viewport), cam, viewport);
      expect(back[0]).toBeCloseTo(pt[0], 9);
      expect(back[1]).toBeCloseTo(pt[1], 9);
    }
  });

  it('round-trips screen -> lngLat -> screen', () => {
    const cam = { center: [10, 50] as LngLat, zoom: 8, bearing: -120 };
    const s = { x: 123.4, y: 1500.2 };
    const back = lngLatToScreen(screenToLngLat(s, cam, viewport), cam, viewport);
    expect(back.x).toBeCloseTo(s.x, 6);
    expect(back.y).toBeCloseTo(s.y, 6);
  });

  it('ignores pitch in the 2D projection', () => {
    const a = lngLatToScreen([106.7, 10.8], { center: [106.6, 10.7], zoom: 11 }, viewport);
    const b = lngLatToScreen(
      [106.7, 10.8],
      { center: [106.6, 10.7], zoom: 11, pitch: 60 },
      viewport,
    );
    expect(b).toEqual(a);
  });

  it('projects across the antimeridian the short way', () => {
    const cam = { center: [179.9, 0] as LngLat, zoom: 8 };
    const s = lngLatToScreen([-179.9, 0], cam, viewport);
    expect(s.x).toBeGreaterThan(540);
    expect(s.x - 540).toBeLessThan(200);
    const back = screenToLngLat(s, cam, viewport);
    expect(back[0]).toBeCloseTo(-179.9, 9);
  });
});
