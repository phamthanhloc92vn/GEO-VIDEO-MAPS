import { describe, expect, it } from 'vitest';
import { exampleSpec } from '@geovideo/scene-spec';
import type { LngLat, VideoSpec } from '@geovideo/scene-spec';
import { lineLengthKm } from '@geovideo/geo';
import { parseVideoSpec } from '@geovideo/scene-spec';
import {
  buildOsrmUrl,
  osrmProfile,
  prepareRoute,
  trimToEndpoints,
  resolveRoutes,
  type FetchLike,
} from '../src/routes.js';

function connectivity(spec: VideoSpec) {
  const scene = spec.scenes.find((s) => s.type === 'connectivity');
  if (!scene || scene.type !== 'connectivity') throw new Error('no connectivity scene');
  return scene;
}

/** A spec whose connectivity destinations have no route (the example may have baked ones). */
function bareSpec(): VideoSpec {
  const spec = structuredClone(exampleSpec) as VideoSpec;
  for (const s of spec.scenes) {
    if (s.type === 'connectivity') for (const d of s.destinations) delete d.route;
  }
  return spec;
}

/** Jagged line from `from` to `to` with `n` points (wiggles of ~3 m that simplification removes). */
function fakeGeometry(from: LngLat, to: LngLat, n = 40): LngLat[] {
  return Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1);
    return [
      from[0] + (to[0] - from[0]) * t + 0.123456789 * 1e-6 * (i % 2),
      from[1] + (to[1] - from[1]) * t + 0.00003 * (i % 2),
    ] as LngLat;
  });
}

function okFetch(calls: string[]): FetchLike {
  return async (url) => {
    calls.push(url);
    const m = /\/route\/v1\/(\w+)\/([\d.-]+),([\d.-]+);([\d.-]+),([\d.-]+)\?/.exec(url);
    if (!m) throw new Error('bad url ' + url);
    const from: LngLat = [Number(m[2]), Number(m[3])];
    const to: LngLat = [Number(m[4]), Number(m[5])];
    return {
      ok: true,
      status: 200,
      json: async () => ({
        code: 'Ok',
        routes: [
          {
            duration: 601.2,
            distance: 7200,
            geometry: { type: 'LineString', coordinates: fakeGeometry(from, to) },
          },
        ],
      }),
    };
  };
}

describe('osrm helpers', () => {
  it('maps walk to foot and everything else to driving', () => {
    expect(osrmProfile('walk')).toBe('foot');
    expect(osrmProfile('drive')).toBe('driving');
    expect(osrmProfile('metro')).toBe('driving');
    expect(osrmProfile(undefined)).toBe('driving');
  });

  it('builds the documented URL (lng,lat order, geojson, full overview)', () => {
    expect(buildOsrmUrl('https://router.project-osrm.org/', 'driving', [1, 2], [3.5, 4.25])).toBe(
      'https://router.project-osrm.org/route/v1/driving/1,2;3.5,4.25?overview=full&geometries=geojson',
    );
  });
});

describe('prepareRoute', () => {
  it('simplifies, rounds to 5 decimals, and anchors both ends exactly', () => {
    const origin: LngLat = [106.7655, 10.8467];
    const dest: LngLat = [106.7745, 10.8475];
    const raw = fakeGeometry([106.76552, 10.84673], [106.77448, 10.84747], 60);
    const out = prepareRoute(raw, origin, dest);
    expect(out[0]).toEqual(origin);
    expect(out[out.length - 1]).toEqual(dest);
    expect(out.length).toBeLessThan(raw.length);
    for (const p of out) {
      expect(Math.round(p[0] * 1e5) / 1e5).toBe(p[0]);
      expect(Math.round(p[1] * 1e5) / 1e5).toBe(p[1]);
    }
    // no consecutive duplicates
    for (let i = 1; i < out.length; i++) expect(out[i]).not.toEqual(out[i - 1]);
  });

  it('does not duplicate endpoints that already match', () => {
    const a: LngLat = [106.7, 10.8];
    const b: LngLat = [106.71, 10.81];
    expect(prepareRoute([a, b], a, b)).toEqual([a, b]);
  });
});

describe('trimToEndpoints', () => {
  it('cuts a perimeter loop that passes the destination and comes back', () => {
    const origin: LngLat = [106.0, 10.0];
    const dest: LngLat = [106.03, 10.0];
    // drives past the destination, loops around and ends on a road 300 m away
    const raw: LngLat[] = [
      [106.0, 10.0],
      [106.01, 10.0],
      [106.02, 10.0],
      [106.0299, 10.0001],
      [106.04, 10.0],
      [106.04, 10.01],
      [106.03, 10.003],
    ];
    expect(trimToEndpoints(raw, origin, dest)).toEqual(raw.slice(0, 4));
  });

  it('keeps short or already-clean lines unchanged', () => {
    const a: LngLat = [106.0, 10.0];
    const b: LngLat = [106.01, 10.0];
    expect(trimToEndpoints([a, b], a, b)).toEqual([a, b]);
    const line: LngLat[] = [a, [106.005, 10.001], b];
    expect(trimToEndpoints(line, a, b)).toEqual(line);
  });
});

describe('resolveRoutes', () => {
  it('fills a route for every destination without one, via the injected fetch', async () => {
    const spec = bareSpec();
    const calls: string[] = [];
    const res = await resolveRoutes(spec, { fetch: okFetch(calls), baseUrl: 'http://osrm.test' });
    const scene = connectivity(res.spec);
    expect(res.resolved).toBe(scene.destinations.length);
    expect(res.skipped).toBe(0);
    expect(res.warnings).toEqual([]);
    expect(calls).toHaveLength(scene.destinations.length);
    // walk -> foot (metro station), drive -> driving
    expect(calls[0]).toContain('http://osrm.test/route/v1/foot/106.7655,10.8467;106.7745,10.8475');
    expect(calls[1]).toContain('/route/v1/driving/');
    for (const d of scene.destinations) {
      expect(d.route && d.route.length).toBeGreaterThanOrEqual(2);
      expect(d.route?.[0]).toEqual(scene.origin);
      expect(d.route?.at(-1)).toEqual(d.location);
    }
    expect(parseVideoSpec(res.spec).success).toBe(true);
  });

  it('does not mutate the input and returns a new spec', async () => {
    const spec = bareSpec();
    const before = JSON.stringify(spec);
    const res = await resolveRoutes(spec, { fetch: okFetch([]) });
    expect(JSON.stringify(spec)).toBe(before);
    expect(res.spec).not.toBe(spec);
    expect(connectivity(spec).destinations[0]?.route).toBeUndefined();
    expect(connectivity(res.spec).destinations[0]?.route).toBeDefined();
  });

  it('keeps existing routes and does not call the network for them', async () => {
    const spec = bareSpec();
    const scene = connectivity(spec);
    const existing: LngLat[] = [scene.origin, scene.destinations[0]!.location];
    scene.destinations[0]!.route = existing;
    const calls: string[] = [];
    const res = await resolveRoutes(spec, { fetch: okFetch(calls) });
    expect(res.skipped).toBe(1);
    expect(res.resolved).toBe(scene.destinations.length - 1);
    expect(calls).toHaveLength(scene.destinations.length - 1);
    expect(connectivity(res.spec).destinations[0]?.route).toEqual(existing);
  });

  it('is a no-op for a fully routed spec (fetch never called)', async () => {
    const first = await resolveRoutes(bareSpec(), { fetch: okFetch([]) });
    const res = await resolveRoutes(first.spec, {
      fetch: async () => {
        throw new Error('network must not be used');
      },
    });
    expect(res.resolved).toBe(0);
    expect(res.warnings).toEqual([]);
    expect(res.spec).toEqual(first.spec);
  });

  it('leaves a destination without route and warns when the request fails', async () => {
    const spec = bareSpec();
    let n = 0;
    const flaky: FetchLike = async (url) => {
      n++;
      if (n === 2) throw new Error('ECONNRESET');
      if (n === 3) return { ok: false, status: 429, json: async () => ({}) };
      if (n === 4) return { ok: true, status: 200, json: async () => ({ code: 'NoRoute' }) };
      return okFetch([])(url);
    };
    const res = await resolveRoutes(spec, { fetch: flaky });
    const dests = connectivity(res.spec).destinations;
    expect(dests[0]?.route).toBeDefined();
    expect(dests[1]?.route).toBeUndefined();
    expect(dests[2]?.route).toBeUndefined();
    expect(dests[3]?.route).toBeUndefined();
    expect(res.resolved).toBe(1);
    expect(res.warnings).toHaveLength(3);
    expect(res.warnings[0]).toMatchObject({ sceneId: 'connectivity', destinationIndex: 1 });
    expect(res.warnings[0]?.message).toContain('ECONNRESET');
    expect(res.warnings[1]?.message).toContain('429');
    expect(res.warnings[2]?.message).toContain('NoRoute');
    expect(parseVideoSpec(res.spec).success).toBe(true);
  });

  it('warns on a malformed geometry', async () => {
    const bad: FetchLike = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ code: 'Ok', routes: [{ geometry: { coordinates: [[1, 2]] } }] }),
    });
    const res = await resolveRoutes(bareSpec(), { fetch: bad });
    expect(res.resolved).toBe(0);
    expect(res.warnings.length).toBe(connectivity(res.spec).destinations.length);
    expect(res.warnings[0]?.message).toContain('no usable route geometry');
  });

  it('keeps the resolved route short compared to the raw geometry', async () => {
    const res = await resolveRoutes(bareSpec(), { fetch: okFetch([]) });
    for (const d of connectivity(res.spec).destinations) {
      expect(d.route!.length).toBeLessThan(10);
      expect(lineLengthKm(d.route!)).toBeGreaterThan(0.5);
    }
  });

  it('leaves non-connectivity scenes untouched (same references)', async () => {
    const spec = bareSpec();
    const res = await resolveRoutes(spec, { fetch: okFetch([]) });
    res.spec.scenes.forEach((s, i) => {
      if (s.type !== 'connectivity') expect(s).toBe(spec.scenes[i]);
    });
  });
});
