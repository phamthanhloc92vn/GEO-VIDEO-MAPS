import { describe, expect, it } from 'vitest';
import { exampleSpec } from '@geovideo/scene-spec';
import type { LngLat, VideoSpec } from '@geovideo/scene-spec';
import { estimateTravelMinutes, fetchRoute, resolveRoutes, type FetchLike } from '../src/index.js';

function bareSpec(): VideoSpec {
  const spec = structuredClone(exampleSpec) as VideoSpec;
  for (const s of spec.scenes) {
    if (s.type === 'connectivity') for (const d of s.destinations) delete d.route;
  }
  return spec;
}

function line(from: LngLat, to: LngLat, n = 10): LngLat[] {
  return Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1);
    return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t] as LngLat;
  });
}

/** OSRM-like fake that reports duration 601.2 s and distance 7200 m for every route. */
function osrm(headers: Record<string, string>[] = []): FetchLike {
  return async (url, init) => {
    headers.push(init?.headers ?? {});
    const m = /\/route\/v1\/\w+\/([\d.-]+),([\d.-]+);([\d.-]+),([\d.-]+)\?/.exec(url)!;
    const from: LngLat = [Number(m[1]), Number(m[2])];
    const to: LngLat = [Number(m[3]), Number(m[4])];
    return {
      ok: true,
      status: 200,
      json: async () => ({
        code: 'Ok',
        routes: [{ duration: 601.2, distance: 7200, geometry: { coordinates: line(from, to) } }],
      }),
    };
  };
}

describe('estimateTravelMinutes', () => {
  it('rounds the OSRM duration UP to whole minutes for driving (and metro)', () => {
    expect(estimateTravelMinutes('drive', { durationSec: 601, distanceM: 5000 })).toBe(11);
    expect(estimateTravelMinutes('drive', { durationSec: 600, distanceM: 5000 })).toBe(10);
    expect(estimateTravelMinutes('metro', { durationSec: 61, distanceM: 900 })).toBe(2);
    expect(estimateTravelMinutes(undefined, { durationSec: 1200, distanceM: 9000 })).toBe(20);
  });

  it('walks at 4.8 km/h from the distance (ignores the car duration)', () => {
    expect(estimateTravelMinutes('walk', { durationSec: 30, distanceM: 400 })).toBe(5);
    expect(estimateTravelMinutes('walk', { durationSec: 30, distanceM: 401 })).toBe(6);
  });

  it('is never below 1 minute', () => {
    expect(estimateTravelMinutes('drive', { durationSec: 4, distanceM: 20 })).toBe(1);
    expect(estimateTravelMinutes('walk', { durationSec: 4, distanceM: 0 })).toBe(1);
  });
});

describe('route durations', () => {
  it('returns duration, distance and minutes per resolved destination', async () => {
    const res = await resolveRoutes(bareSpec(), { fetch: osrm() });
    expect(res.details).toHaveLength(res.resolved);
    const walk = res.details.find((d) => d.mode === 'walk');
    const drive = res.details.find((d) => d.mode === 'drive');
    expect(walk).toMatchObject({ sceneId: 'connectivity', distanceM: 7200, travelMinutes: 90 });
    expect(drive).toMatchObject({ durationSec: 601.2, travelMinutes: 11 });
    expect(res.details.map((d) => d.destinationIndex)).toEqual([0, 1, 2, 3]);
  });

  it('reports no details for failures', async () => {
    const res = await resolveRoutes(bareSpec(), {
      fetch: async () => ({ ok: false, status: 500, json: async () => ({}) }),
    });
    expect(res.details).toEqual([]);
  });

  it('fetchRoute falls back to the route length when OSRM omits duration/distance', async () => {
    const noMetrics: FetchLike = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        code: 'Ok',
        routes: [{ geometry: { coordinates: line([106.7, 10.8], [106.74, 10.8]) } }],
      }),
    });
    const { metrics } = await fetchRoute(
      noMetrics,
      'http://osrm.test',
      { mode: 'drive', location: [106.74, 10.8] },
      [106.7, 10.8],
    );
    expect(metrics.distanceM).toBeGreaterThan(4000);
    expect(metrics.durationSec).toBeGreaterThan(300);
  });

  it('sends the descriptive User-Agent', async () => {
    const seen: Record<string, string>[] = [];
    await resolveRoutes(bareSpec(), { fetch: osrm(seen) });
    expect(seen[0]?.['User-Agent']).toMatch(/^geovideo-maps\/0\.1 \(\+https:\/\//);
  });
});
