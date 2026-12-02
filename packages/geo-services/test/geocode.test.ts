import { describe, expect, it } from 'vitest';
import {
  Geocoder,
  GeocodeError,
  buildSearchUrl,
  matchesCategory,
  pickBest,
  viewboxAround,
  type FetchLike,
  type GeocodeResult,
} from '../src/index.js';

interface Call {
  url: string;
  headers: Record<string, string>;
  at: number;
}

/** Fake clock + sleep: sleeping advances the clock; nothing really waits. */
function makeClock() {
  let t = 1_000_000;
  const sleeps: number[] = [];
  return {
    now: () => t,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      t += ms;
    },
    sleeps,
    advance: (ms: number) => (t += ms),
  };
}

function fakeNominatim(
  body: unknown,
  calls: Call[],
  clock: { now(): number },
  status = 200,
): FetchLike {
  return async (url, init) => {
    calls.push({ url, headers: init?.headers ?? {}, at: clock.now() });
    return { ok: status === 200, status, json: async () => body };
  };
}

const HOSPITAL = {
  lat: '10.8490',
  lon: '106.7550',
  display_name: 'Bệnh viện Thủ Đức, Thủ Đức',
  category: 'amenity',
  type: 'hospital',
  importance: 0.3,
};
const SHOP = {
  lat: '10.85',
  lon: '106.76',
  display_name: 'Cửa hàng Bệnh viện',
  category: 'shop',
  type: 'chemist',
  importance: 0.5,
};

describe('buildSearchUrl / viewbox', () => {
  it('uses the documented parameters (jsonv2, limit 5, vn, vi)', () => {
    const url = new URL(buildSearchUrl('https://nominatim.openstreetmap.org/', 'Ga Bình Thái'));
    expect(url.origin + url.pathname).toBe('https://nominatim.openstreetmap.org/search');
    expect(url.searchParams.get('format')).toBe('jsonv2');
    expect(url.searchParams.get('limit')).toBe('5');
    expect(url.searchParams.get('countrycodes')).toBe('vn');
    expect(url.searchParams.get('accept-language')).toBe('vi');
    expect(url.searchParams.get('q')).toBe('Ga Bình Thái');
    expect(url.searchParams.has('viewbox')).toBe(false);
    expect(url.searchParams.has('bounded')).toBe(false);
  });

  it('adds a bounded 25 km viewbox (left,top,right,bottom) around a center', () => {
    const url = new URL(buildSearchUrl('http://x.test', 'Vincom', { near: [106.7655, 10.8467] }));
    expect(url.searchParams.get('bounded')).toBe('1');
    const [l, t, r, b] = url.searchParams.get('viewbox')!.split(',').map(Number) as [
      number,
      number,
      number,
      number,
    ];
    expect(l).toBeLessThan(106.7655);
    expect(r).toBeGreaterThan(106.7655);
    expect(t).toBeGreaterThan(10.8467);
    expect(b).toBeLessThan(10.8467);
    expect(t - b).toBeCloseTo(2 * (25 / 111.32), 3);
  });

  it('scales the longitude span with latitude', () => {
    const [l0, , r0] = viewboxAround([106, 0], 10).split(',').map(Number) as number[];
    const [l1, , r1] = viewboxAround([106, 60], 10).split(',').map(Number) as number[];
    expect((r1 as number) - (l1 as number)).toBeGreaterThan((r0 as number) - (l0 as number));
  });
});

describe('category matching and best pick', () => {
  const toResult = (r: typeof HOSPITAL): GeocodeResult => ({
    lngLat: [Number(r.lon), Number(r.lat)],
    displayName: r.display_name,
    class: r.category,
    type: r.type,
    importance: r.importance,
  });

  it('matches OSM class/type pairs per category', () => {
    expect(matchesCategory('hospital', 'amenity', 'hospital')).toBe(true);
    expect(matchesCategory('hospital', 'shop', 'chemist')).toBe(false);
    expect(matchesCategory('metro', 'railway', 'station')).toBe(true);
    expect(matchesCategory('airport', 'aeroway', 'aerodrome')).toBe(true);
    expect(matchesCategory('other', 'amenity', 'hospital')).toBe(false);
  });

  it('prefers the matching class over a more important wrong one', () => {
    const best = pickBest([toResult(SHOP), toResult(HOSPITAL)], { category: 'hospital' });
    expect(best?.class).toBe('amenity');
  });

  it('falls back to highest importance without a category, and null when empty', () => {
    expect(pickBest([toResult(HOSPITAL), toResult(SHOP)])?.class).toBe('shop');
    expect(pickBest([])).toBeNull();
  });
});

describe('Geocoder', () => {
  it('returns lngLat (lon,lat order), name, class/type and importance', async () => {
    const clock = makeClock();
    const g = new Geocoder({ fetch: fakeNominatim([HOSPITAL], [], clock), ...clock });
    const r = await g.search('Bệnh viện Thủ Đức', { category: 'hospital' });
    expect(r).toEqual({
      lngLat: [106.755, 10.849],
      displayName: 'Bệnh viện Thủ Đức, Thủ Đức',
      class: 'amenity',
      type: 'hospital',
      importance: 0.3,
    });
  });

  it('sends the descriptive User-Agent (no email) on every request', async () => {
    const clock = makeClock();
    const calls: Call[] = [];
    const g = new Geocoder({ fetch: fakeNominatim([], calls, clock), ...clock });
    await g.search('a');
    expect(calls[0]?.headers['User-Agent']).toBe(
      'geovideo-maps/0.1 (+https://github.com/phamthanhloc92vn/GEO-VIDEO-MAPS)',
    );
    expect(calls[0]?.headers['User-Agent']).not.toMatch(/@/);
  });

  it('serializes requests at least 1 s apart using the injected sleep (instant in tests)', async () => {
    const clock = makeClock();
    const calls: Call[] = [];
    const g = new Geocoder({ fetch: fakeNominatim([HOSPITAL], calls, clock), ...clock });
    await Promise.all([g.search('một'), g.search('hai'), g.search('ba')]);
    expect(calls).toHaveLength(3);
    expect(calls[1]!.at - calls[0]!.at).toBeGreaterThanOrEqual(1000);
    expect(calls[2]!.at - calls[1]!.at).toBeGreaterThanOrEqual(1000);
    expect(clock.sleeps).toHaveLength(2); // the first request needs no wait
  });

  it('does not sleep when enough time has already passed', async () => {
    const clock = makeClock();
    const g = new Geocoder({ fetch: fakeNominatim([HOSPITAL], [], clock), ...clock });
    await g.search('một');
    clock.advance(5000);
    await g.search('hai');
    expect(clock.sleeps).toEqual([]);
  });

  it('caches identical queries (same viewbox) and counts network requests', async () => {
    const clock = makeClock();
    const calls: Call[] = [];
    const g = new Geocoder({ fetch: fakeNominatim([HOSPITAL], calls, clock), ...clock });
    await g.search('Vincom');
    await g.search(' Vincom ');
    await g.search('Vincom', { near: [106.76, 10.85] });
    await g.search('Vincom', { near: [106.76, 10.85], category: 'mall' }); // same URL -> cached
    expect(calls).toHaveLength(2);
    expect(g.requestCount).toBe(2);
    expect(calls[1]!.url).toContain('bounded=1');
  });

  it('returns null for no result and skips the network for an empty query', async () => {
    const clock = makeClock();
    const calls: Call[] = [];
    const g = new Geocoder({ fetch: fakeNominatim([], calls, clock), ...clock });
    expect(await g.search('không có')).toBeNull();
    expect(await g.search('   ')).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('throws GeocodeError on HTTP errors and does not cache failures', async () => {
    const clock = makeClock();
    const calls: Call[] = [];
    const bad = new Geocoder({ fetch: fakeNominatim({}, calls, clock, 429), ...clock });
    await expect(bad.search('x')).rejects.toThrow(GeocodeError);
    await expect(bad.search('x')).rejects.toThrow(/429/);
    expect(calls).toHaveLength(2); // retried, not cached
  });

  it('rejects a non-list body, drops garbage rows, and wraps network errors', async () => {
    const clock = makeClock();
    const notList = new Geocoder({ fetch: fakeNominatim({ error: 1 }, [], clock), ...clock });
    await expect(notList.search('y')).rejects.toThrow(/not a list/);

    const garbage = new Geocoder({
      fetch: fakeNominatim(
        [{ lat: 'x', lon: '1' }, { lat: '99', lon: '1' }, null, HOSPITAL],
        [],
        clock,
      ),
      ...clock,
    });
    expect((await garbage.searchAll('z')).length).toBe(1);

    const down = new Geocoder({
      fetch: async () => {
        throw new Error('ECONNRESET');
      },
      ...clock,
    });
    await expect(down.search('q')).rejects.toThrow(/ECONNRESET/);
  });

  it('keeps going after a failed request in the queue', async () => {
    const clock = makeClock();
    let n = 0;
    const flaky: FetchLike = async () => {
      n++;
      return n === 1
        ? { ok: false, status: 503, json: async () => ({}) }
        : { ok: true, status: 200, json: async () => [HOSPITAL] };
    };
    const g = new Geocoder({ fetch: flaky, ...clock });
    const [a, b] = await Promise.allSettled([g.search('một'), g.search('hai')]);
    expect(a.status).toBe('rejected');
    expect(b.status).toBe('fulfilled');
  });
});
