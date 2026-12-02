import { Geocoder, GeocodeError, USER_AGENT } from '@geovideo/geo-services';
import type { FetchLike, GeocodeResult } from '@geovideo/geo-services';

/**
 * Network policy for the public Nominatim / OSRM demo servers, shared by `GET /geo/search` and
 * `POST /geo/routes`:
 *  - identifying User-Agent (USER_AGENT, no personal data; the browser's headers / IP are never
 *    forwarded: the Worker makes the request itself);
 *  - at most one request per second PER ISOLATE: every outgoing request reserves a time slot
 *    synchronously (so concurrent requests of one isolate queue up) and sleeps until it;
 *  - answers are cached (Cache API where it works, plus a small per-isolate LRU because the
 *    Cache API does nothing on *.workers.dev).
 * Only the typed place text / coordinates leave the Worker.
 */

export const NOMINATIM_INTERVAL_MS = 1100;
export const OSRM_INTERVAL_MS = 1000;
const CACHE_TTL_SEC = 24 * 3600;
const MEMORY_CACHE_MAX = 64;
export { USER_AGENT };

export type Sleep = (ms: number) => Promise<void>;

/** Hands out one time slot per call, `intervalMs` apart; state is a plain number (no shared promises). */
export class SlotLimiter {
  private next = 0;
  constructor(
    private readonly intervalMs: number,
    private readonly now: () => number = Date.now,
    private readonly sleep: Sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  async wait(): Promise<void> {
    const t = this.now();
    const slot = Math.max(t, this.next);
    this.next = slot + this.intervalMs;
    if (slot > t) await this.sleep(slot - t);
  }
}

/** Per-isolate singletons (module scope lives as long as the isolate). */
export const nominatimLimiter = new SlotLimiter(NOMINATIM_INTERVAL_MS);
export const osrmLimiter = new SlotLimiter(OSRM_INTERVAL_MS);

const memory = new Map<string, unknown>();
function memoryGet(key: string): unknown {
  if (!memory.has(key)) return undefined;
  const value = memory.get(key);
  memory.delete(key);
  memory.set(key, value); // refresh recency
  return value;
}
function memorySet(key: string, value: unknown): void {
  memory.set(key, value);
  if (memory.size > MEMORY_CACHE_MAX) memory.delete(memory.keys().next().value as string);
}

export interface GeoNetwork {
  fetch: typeof fetch;
  /** Cache API cache (undefined where it does not exist, e.g. Node tests). */
  cache?: Cache | undefined;
  limiter?: SlotLimiter;
}

function defaultCache(): Cache | undefined {
  const c = (globalThis as { caches?: { default?: Cache } }).caches;
  return c?.default;
}

/** A `FetchLike` for geo-services that adds the rate limit and the response cache. */
export function politeFetch(net: GeoNetwork, limiter: SlotLimiter, useCache: boolean): FetchLike {
  const cache = useCache ? (net.cache ?? defaultCache()) : undefined;
  return async (input, init) => {
    const cacheKey = new Request(input, { method: 'GET' });
    if (useCache) {
      const mem = memoryGet(input);
      if (mem !== undefined) return fakeResponse(mem);
      const hit = await cache?.match(cacheKey).catch(() => undefined);
      if (hit?.ok) {
        const body: unknown = await hit.json();
        memorySet(input, body);
        return fakeResponse(body);
      }
    }
    await (net.limiter ?? limiter).wait();
    const res = await net.fetch(input, {
      ...(init?.signal ? { signal: init.signal } : {}),
      headers: { ...init?.headers, 'User-Agent': USER_AGENT },
    });
    if (!res.ok) return res;
    const body: unknown = await res.json();
    if (useCache) {
      memorySet(input, body);
      await cache
        ?.put(
          cacheKey,
          new Response(JSON.stringify(body), {
            headers: {
              'content-type': 'application/json',
              'cache-control': `public, max-age=${CACHE_TTL_SEC}`,
            },
          }),
        )
        .catch(() => undefined);
    }
    return fakeResponse(body);
  };
}

function fakeResponse(body: unknown) {
  return { ok: true, status: 200, json: async () => body };
}

export interface SearchParams {
  q: string;
  near?: [number, number];
  radiusKm?: number;
}

/** Looks the text up on Nominatim (max 5 candidates). Throws `GeocodeError` on upstream failures. */
export async function searchPlaces(
  net: GeoNetwork,
  params: SearchParams,
): Promise<GeocodeResult[]> {
  const geocoder = new Geocoder({
    fetch: politeFetch(net, nominatimLimiter, true),
    minIntervalMs: 0, // the limiter above owns the rate
  });
  return geocoder.searchAll(params.q, {
    ...(params.near ? { near: params.near } : {}),
    ...(params.radiusKm !== undefined ? { radiusKm: params.radiusKm } : {}),
  });
}

export { GeocodeError };
