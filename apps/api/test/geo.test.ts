import { beforeEach, describe, expect, it } from 'vitest';
import { exampleSpec } from '@geovideo/scene-spec';
import { handleRequest } from '../src/app.js';
import { SlotLimiter, USER_AGENT } from '../src/geo.js';
import { BASE, auth, createTestEnv, fakeBackends, jsonInit } from './helpers.js';
import type { TestEnv } from './helpers.js';

let t: TestEnv;
const bodyOf = async (res: Response) => (await res.json()) as any;

interface Seen {
  url: string;
  ua: string | null;
}

const NOMINATIM_BODY = [
  {
    lat: '10.8467',
    lon: '106.7655',
    display_name: 'Xa lộ Hà Nội, Thủ Đức',
    category: 'highway',
    type: 'primary',
    importance: 0.5,
  },
];

function osrmBody() {
  return {
    code: 'Ok',
    routes: [
      {
        duration: 600,
        distance: 5000,
        geometry: {
          coordinates: [
            [106.7655, 10.8467],
            [106.77, 10.85],
            [106.78, 10.86],
          ],
        },
      },
    ],
  };
}

function fakeFetch(seen: Seen[], body: (url: string) => unknown, status = 200): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    seen.push({ url, ua: new Headers(init?.headers).get('user-agent') });
    return new Response(JSON.stringify(body(url)), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
}

/** Instant limiter that records the sleeps it asked for. */
function recordingLimiter(sleeps: number[], clock = { t: 1000 }) {
  return new SlotLimiter(
    1000,
    () => clock.t,
    async (ms) => {
      sleeps.push(ms);
      clock.t += ms;
    },
  );
}

class MemoryCache {
  store = new Map<string, Response>();
  async match(req: Request) {
    return this.store.get(req.url)?.clone();
  }
  async put(req: Request, res: Response) {
    this.store.set(req.url, res);
  }
}

const call = (
  path: string,
  init: RequestInit = {},
  overrides: Parameters<typeof handleRequest>[2] = {},
) =>
  handleRequest(
    new Request(`${BASE}${path}`, init),
    t.env,
    { backends: fakeBackends(), ...overrides },
    () => {},
  );

beforeEach(async () => {
  t = await createTestEnv();
});

describe('GET /', () => {
  it('describes the service without a key', async () => {
    const res = await call('/');
    expect(res.status).toBe(200);
    const body = await bodyOf(res);
    expect(body).toMatchObject({ name: 'geovideo-api', version: expect.any(String) });
    expect(body.links.health).toBe(`${BASE}/health`);
    expect(body.links.docs).toMatch(/^https:\/\//);
  });
});

describe('GET /geo/search', () => {
  it('requires the API key', async () => {
    expect((await call('/geo/search?q=abc')).status).toBe(401);
  });

  it('validates q, near and radiusKm', async () => {
    for (const q of ['', '?q=a', `?q=${'x'.repeat(201)}`, '?q=ok&near=abc', '?q=ok&near=200,10']) {
      const res = await call(`/geo/search${q}`, { headers: auth() });
      expect(res.status, q).toBe(400);
    }
    const bad = await call('/geo/search?q=ok&radiusKm=1000', { headers: auth() });
    expect((await bodyOf(bad)).error.code).toBe('invalid_radius');
  });

  it('asks Nominatim with the identifying User-Agent, Vietnam only, and returns candidates', async () => {
    const seen: Seen[] = [];
    const res = await call(
      '/geo/search?q=Xa%20l%E1%BB%99%20H%C3%A0%20N%E1%BB%99i&near=106.76,10.84&radiusKm=5',
      { headers: auth() },
      { fetch: fakeFetch(seen, () => NOMINATIM_BODY), geoLimiter: recordingLimiter([]) },
    );
    expect(res.status).toBe(200);
    const body = await bodyOf(res);
    expect(body.results).toEqual([
      expect.objectContaining({ lngLat: [106.7655, 10.8467], class: 'highway' }),
    ]);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.ua).toBe(USER_AGENT);
    expect(USER_AGENT).toBe(
      'geovideo-maps/0.1 (+https://github.com/phamthanhloc92vn/GEO-VIDEO-MAPS)',
    );
    const u = new URL(seen[0]!.url);
    expect(u.hostname).toBe('nominatim.openstreetmap.org');
    expect(u.searchParams.get('countrycodes')).toBe('vn');
    expect(u.searchParams.get('viewbox')).toBeTruthy();
    expect(u.searchParams.get('bounded')).toBe('1');
  });

  it('never forwards the caller headers or key upstream', async () => {
    const heads: Headers[] = [];
    const f = (async (_i: unknown, init?: RequestInit) => {
      heads.push(new Headers(init?.headers));
      return new Response(JSON.stringify([]), { status: 200 });
    }) as typeof fetch;
    await call(
      '/geo/search?q=thu%20duc',
      { headers: auth({ origin: 'https://app.test', 'x-forwarded-for': '1.2.3.4' }) },
      { fetch: f, geoLimiter: recordingLimiter([]) },
    );
    expect([...heads[0]!.keys()].sort()).toEqual(['accept', 'user-agent']);
  });

  it('spaces upstream requests one second apart (per isolate)', async () => {
    const sleeps: number[] = [];
    const limiter = recordingLimiter(sleeps);
    const seen: Seen[] = [];
    const overrides = { fetch: fakeFetch(seen, () => NOMINATIM_BODY), geoLimiter: limiter };
    await call('/geo/search?q=alpha%20beta', { headers: auth() }, overrides);
    await call('/geo/search?q=gamma%20delta', { headers: auth() }, overrides);
    await call('/geo/search?q=omega%20sigma', { headers: auth() }, overrides);
    expect(seen).toHaveLength(3);
    expect(sleeps).toHaveLength(2);
    expect(sleeps.every((ms) => ms >= 1000 - 5)).toBe(true);
  });

  it('serves repeated searches from the Cache API without a second upstream request', async () => {
    const seen: Seen[] = [];
    const cache = new MemoryCache();
    const overrides = {
      fetch: fakeFetch(seen, () => NOMINATIM_BODY),
      cache: cache as unknown as Cache,
      geoLimiter: recordingLimiter([]),
    };
    const q = `/geo/search?q=cache%20probe%20${Math.random().toString(36).slice(2)}`;
    await call(q, { headers: auth() }, overrides);
    expect(cache.store.size).toBe(1);
    // fresh isolate memory is simulated by a different query string case: use the Cache path only
    const again = await call(q, { headers: auth() }, overrides);
    expect(again.status).toBe(200);
    expect(seen).toHaveLength(1);
  });

  it('maps an upstream failure to 502 with a Vietnamese message', async () => {
    const seen: Seen[] = [];
    const res = await call(
      `/geo/search?q=fail%20${Math.random().toString(36).slice(2)}`,
      { headers: auth() },
      { fetch: fakeFetch(seen, () => ({}), 503), geoLimiter: recordingLimiter([]) },
    );
    expect(res.status).toBe(502);
    expect((await bodyOf(res)).error.code).toBe('geocode_unavailable');
  });
});

describe('POST /geo/routes', () => {
  const bare = () => {
    const spec = structuredClone(exampleSpec);
    for (const s of spec.scenes) {
      if (s.type === 'connectivity') {
        s.destinations = s.destinations.map((d) => {
          const copy = { ...d };
          delete copy.route;
          delete copy.travelMinutes;
          return copy;
        });
      }
    }
    return spec;
  };

  it('requires the key and a valid spec', async () => {
    expect((await call('/geo/routes', jsonInit('POST', { spec: bare() }, {}))).status).toBe(401);
    const bad = await call('/geo/routes', jsonInit('POST', { spec: { version: '1' } }));
    expect(bad.status).toBe(422);
    expect((await bodyOf(bad)).error.details.issues.length).toBeGreaterThan(0);
  });

  it('fills routes and minutes (OSRM) and returns a valid spec', async () => {
    const seen: Seen[] = [];
    const res = await call('/geo/routes', jsonInit('POST', { spec: bare() }), {
      fetch: fakeFetch(seen, osrmBody),
      geoLimiter: recordingLimiter([]),
    });
    expect(res.status).toBe(200);
    const body = await bodyOf(res);
    expect(body.resolved).toBe(4);
    expect(body.warnings).toEqual([]);
    const scene = body.spec.scenes.find((s: any) => s.type === 'connectivity');
    for (const d of scene.destinations) {
      expect(d.route.length).toBeGreaterThanOrEqual(2);
      expect(d.travelMinutes).toBeGreaterThan(0);
    }
    expect(seen.every((s) => s.url.startsWith('https://router.project-osrm.org/route/v1/'))).toBe(
      true,
    );
    expect(seen.every((s) => s.ua === USER_AGENT)).toBe(true);
  });

  it('keeps typed minutes and existing routes unless force is set', async () => {
    const spec = structuredClone(exampleSpec);
    const seen: Seen[] = [];
    const keep = await bodyOf(
      await call('/geo/routes', jsonInit('POST', { spec }), {
        fetch: fakeFetch(seen, osrmBody),
        geoLimiter: recordingLimiter([]),
      }),
    );
    expect(seen).toHaveLength(0);
    expect(keep.skipped).toBe(4);
    const forced = await bodyOf(
      await call('/geo/routes', jsonInit('POST', { spec, force: true, sceneId: 'connectivity' }), {
        fetch: fakeFetch(seen, osrmBody),
        geoLimiter: recordingLimiter([]),
      }),
    );
    expect(seen).toHaveLength(4);
    const scene = forced.spec.scenes.find((s: any) => s.type === 'connectivity');
    expect(scene.destinations[0].travelMinutes).toBe(63); // walk: 5 km at 4.8 km/h
  });

  it('reports failed destinations as warnings and still answers 200', async () => {
    const res = await call('/geo/routes', jsonInit('POST', { spec: bare() }), {
      fetch: fakeFetch([], () => ({}), 500),
      geoLimiter: recordingLimiter([]),
    });
    const body = await bodyOf(res);
    expect(res.status).toBe(200);
    expect(body.resolved).toBe(0);
    expect(body.warnings).toHaveLength(4);
  });

  it('rejects an unknown scene id', async () => {
    const res = await call('/geo/routes', jsonInit('POST', { spec: bare(), sceneId: 'nope' }));
    expect((await bodyOf(res)).error.code).toBe('scene_not_found');
  });
});

describe('GET /projects (lastRender)', () => {
  it('adds the newest render state of every project (null when none)', async () => {
    for (const id of ['a1', 'b1']) {
      const res = await call('/projects', jsonInit('POST', { id, name: id }));
      expect(res.status).toBe(201);
    }
    const render = await call('/projects/a1/renders', jsonInit('POST', { voiceover: false }), {
      backends: fakeBackends(),
    });
    expect(render.status).toBe(202);
    const list = await bodyOf(await call('/projects', { headers: auth() }));
    const byId = Object.fromEntries(list.projects.map((p: any) => [p.id, p.lastRender]));
    expect(byId['b1']).toBeNull();
    expect(byId['a1']).toMatchObject({ state: 'queued', progress: 0 });
  });
});
