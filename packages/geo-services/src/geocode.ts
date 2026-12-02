import { haversineKm } from '@geovideo/geo';
import type { Destination, LngLat } from '@geovideo/scene-spec';
import { USER_AGENT } from './routes.js';
import type { FetchLike } from './routes.js';

export type PoiCategory = Destination['category'];

/**
 * Nominatim (OpenStreetMap) geocoding client. Follows the public usage policy
 * (https://operations.osmfoundation.org/policies/nominatim/): a descriptive User-Agent, at most
 * one request per second (requests are serialized with a delay), no bulk use, and results are
 * cached in memory so the same query is never sent twice. Only the typed place text and an
 * optional bounding box leave the machine.
 */
export const DEFAULT_NOMINATIM_BASE_URL = 'https://nominatim.openstreetmap.org';
/** Policy says "max 1 request per second"; a little headroom avoids borderline rejections. */
export const DEFAULT_MIN_INTERVAL_MS = 1100;
export const DEFAULT_NEARBY_RADIUS_KM = 25;
const REQUEST_TIMEOUT_MS = 20_000;

export interface GeocodeResult {
  lngLat: LngLat;
  displayName: string;
  /** OSM class (jsonv2 "category"), e.g. "amenity", "railway", "place". */
  class: string;
  /** OSM type, e.g. "hospital", "station". */
  type: string;
  importance: number;
}

export interface GeocodeOptions {
  /** Restrict (bounded) to a box of `radiusKm` around this point. */
  near?: LngLat;
  radiusKm?: number;
  /** Prefer results whose OSM class/type fits the category. */
  category?: PoiCategory;
}

export interface GeocoderOptions {
  /** Injected in tests; defaults to the global `fetch`. */
  fetch?: FetchLike;
  baseUrl?: string;
  userAgent?: string;
  /** Minimum delay between two network requests. Tests inject a fake `sleep`/`now`. */
  minIntervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export class GeocodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GeocodeError';
  }
}

const KM_PER_DEG_LAT = 111.32;

/** Nominatim `viewbox` = left,top,right,bottom (lon_min,lat_max,lon_max,lat_min). */
export function viewboxAround(center: LngLat, radiusKm: number): string {
  const dLat = radiusKm / KM_PER_DEG_LAT;
  const dLng = radiusKm / (KM_PER_DEG_LAT * Math.max(0.01, Math.cos((center[1] * Math.PI) / 180)));
  const f = (n: number) => n.toFixed(5);
  return [f(center[0] - dLng), f(center[1] + dLat), f(center[0] + dLng), f(center[1] - dLat)].join(
    ',',
  );
}

export function buildSearchUrl(
  baseUrl: string,
  query: string,
  options: GeocodeOptions = {},
): string {
  const params = new URLSearchParams({
    format: 'jsonv2',
    limit: '5',
    countrycodes: 'vn',
    'accept-language': 'vi',
    q: query,
  });
  if (options.near) {
    params.set(
      'viewbox',
      viewboxAround(options.near, options.radiusKm ?? DEFAULT_NEARBY_RADIUS_KM),
    );
    params.set('bounded', '1');
  }
  return `${baseUrl.replace(/\/+$/, '')}/search?${params.toString()}`;
}

/** OSM class -> allowed types per category ('*' = any type of that class). */
const CATEGORY_MATCH: Record<PoiCategory, Record<string, readonly string[]>> = {
  school: { amenity: ['school', 'college', 'university', 'kindergarten'] },
  hospital: { amenity: ['hospital', 'clinic', 'doctors'], healthcare: ['*'] },
  mall: { shop: ['mall', 'department_store', 'supermarket'], amenity: ['marketplace'] },
  airport: { aeroway: ['aerodrome', 'terminal'] },
  metro: {
    railway: ['station', 'subway_entrance', 'halt', 'tram_stop'],
    public_transport: ['station', 'stop_position', 'platform'],
  },
  highway: { highway: ['motorway', 'motorway_junction', 'trunk', 'primary'] },
  park: { leisure: ['park', 'garden', 'nature_reserve'] },
  other: {},
};

export function matchesCategory(category: PoiCategory, osmClass: string, osmType: string): boolean {
  const types = CATEGORY_MATCH[category][osmClass];
  return !!types && (types.includes('*') || types.includes(osmType));
}

/** Best candidate: highest importance, +1 when the OSM class/type fits the wanted category. */
export function pickBest(
  candidates: readonly GeocodeResult[],
  options: GeocodeOptions = {},
): GeocodeResult | null {
  let best: GeocodeResult | null = null;
  let bestScore = -Infinity;
  for (const c of candidates) {
    let score = c.importance;
    if (options.category && matchesCategory(options.category, c.class, c.type)) score += 1;
    // tiny tie-break: nearer to the search center wins
    if (options.near) score -= haversineKm(options.near, c.lngLat) / 1000;
    if (score > bestScore) {
      best = c;
      bestScore = score;
    }
  }
  return best;
}

function parseCandidates(body: unknown): GeocodeResult[] {
  if (!Array.isArray(body)) throw new GeocodeError('Nominatim response is not a list');
  const out: GeocodeResult[] = [];
  for (const raw of body) {
    if (typeof raw !== 'object' || raw === null) continue;
    const r = raw as Record<string, unknown>;
    const lat = Number(r['lat']);
    const lon = Number(r['lon']);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (lon < -180 || lon > 180 || lat < -90 || lat > 90) continue;
    const imp = Number(r['importance']);
    out.push({
      lngLat: [lon, lat],
      displayName: typeof r['display_name'] === 'string' ? r['display_name'] : '',
      class: String(r['category'] ?? r['class'] ?? ''),
      type: String(r['type'] ?? ''),
      importance: Number.isFinite(imp) ? imp : 0,
    });
  }
  return out;
}

export class Geocoder {
  private readonly doFetch: FetchLike;
  private readonly baseUrl: string;
  private readonly userAgent: string;
  private readonly minIntervalMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly cache = new Map<string, Promise<GeocodeResult[]>>();
  private chain: Promise<unknown> = Promise.resolve();
  private lastRequestAt = -Infinity;
  /** Number of requests that actually hit the network (cache hits excluded). */
  requestCount = 0;

  constructor(options: GeocoderOptions = {}) {
    this.doFetch = options.fetch ?? ((input, init) => fetch(input, init) as ReturnType<FetchLike>);
    this.baseUrl = options.baseUrl ?? DEFAULT_NOMINATIM_BASE_URL;
    this.userAgent = options.userAgent ?? USER_AGENT;
    this.minIntervalMs = options.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS;
    this.sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = options.now ?? Date.now;
  }

  /** All candidates (max 5) for the query, in Nominatim order. Cached per URL. */
  searchAll(query: string, options: GeocodeOptions = {}): Promise<GeocodeResult[]> {
    const q = query.trim();
    if (!q) return Promise.resolve([]);
    const url = buildSearchUrl(this.baseUrl, q, options);
    let hit = this.cache.get(url);
    if (!hit) {
      hit = this.enqueue(url);
      this.cache.set(url, hit);
      // a failed lookup must not be cached forever
      hit.catch(() => this.cache.delete(url));
    }
    return hit;
  }

  /** The best candidate or null when nothing was found. Throws `GeocodeError` on HTTP problems. */
  async search(query: string, options: GeocodeOptions = {}): Promise<GeocodeResult | null> {
    return pickBest(await this.searchAll(query, options), options);
  }

  private enqueue(url: string): Promise<GeocodeResult[]> {
    const run = async (): Promise<GeocodeResult[]> => {
      const wait = this.lastRequestAt + this.minIntervalMs - this.now();
      if (wait > 0) await this.sleep(wait);
      this.lastRequestAt = this.now();
      this.requestCount++;
      let res;
      try {
        res = await this.doFetch(url, {
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          headers: { 'User-Agent': this.userAgent, Accept: 'application/json' },
        });
      } catch (error) {
        throw new GeocodeError(
          `Nominatim request failed (${error instanceof Error ? error.message : String(error)})`,
        );
      }
      if (!res.ok) throw new GeocodeError(`Nominatim HTTP ${res.status}`);
      return parseCandidates(await res.json());
    };
    const result = this.chain.then(run, run);
    this.chain = result.catch(() => undefined);
    return result;
  }
}
