import { haversineKm, lineLengthKm, simplifyLine } from '@geovideo/geo';
import type { LngLat, Scene } from '@geovideo/scene-spec';

/**
 * Build-time road routing for `connectivity` scenes. Renders must be deterministic and must not
 * depend on a routing server, so routes are resolved ONCE here (spec -> spec with `route` filled)
 * and then baked into the JSON; the renderer only ever reads `destination.route`.
 */

/** Public OSRM demo server (best effort, rate limited: fine for a handful of baked routes). */
export const DEFAULT_OSRM_BASE_URL = 'https://router.project-osrm.org';
export const DEFAULT_SIMPLIFY_TOLERANCE_M = 15;
const COORD_DECIMALS = 5;
const REQUEST_TIMEOUT_MS = 20_000;

/** Descriptive client id, no personal data (public servers ask for one). */
export const USER_AGENT = 'geovideo-maps/0.1 (+https://github.com/phamthanhloc92vn/GEO-VIDEO-MAPS)';

export type FetchLike = (
  input: string,
  init?: { signal?: AbortSignal; headers?: Record<string, string> },
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export interface ResolveRoutesOptions {
  /** Injected in tests; defaults to the global `fetch`. */
  fetch?: FetchLike;
  baseUrl?: string;
  /** Douglas-Peucker tolerance in meters (default 15). */
  toleranceMeters?: number;
}

export interface RouteWarning {
  sceneId: string;
  destinationIndex: number;
  destination: string;
  message: string;
}

/** What OSRM said about one route (before our trimming), plus the travel time derived from it. */
export interface RouteMetrics {
  /** OSRM driving duration in seconds. */
  durationSec: number;
  /** OSRM distance in meters. */
  distanceM: number;
}

export interface RouteDetail {
  sceneId: string;
  destinationIndex: number;
  destination: string;
  mode: Destination['mode'];
  durationSec: number;
  distanceM: number;
  /** Whole minutes, see `estimateTravelMinutes`. */
  travelMinutes: number;
}

export interface ResolveRoutesResult<T> {
  /** A NEW spec (the input is never mutated; untouched parts are shared by reference). */
  spec: T;
  /** Destinations that got a route in this call. */
  resolved: number;
  /** Destinations that already had a route (left as they were). */
  skipped: number;
  /** Destinations left without a route (the scene falls back to an arc). */
  warnings: RouteWarning[];
  /** Duration / distance / minutes for every route resolved in this call. */
  details: RouteDetail[];
}

type Destination = Extract<Scene, { type: 'connectivity' }>['destinations'][number];

/** Average walking speed used to turn a distance into minutes (the public OSRM demo is car-only). */
export const WALK_SPEED_KMH = 4.8;

/**
 * Travel time in whole minutes (at least 1). Drive: OSRM duration rounded UP. Walk: distance at
 * 4.8 km/h rounded up (the demo server only has the car profile, so its duration is meaningless on
 * foot). Metro (and unknown): estimated like driving, callers should keep a given value instead.
 */
export function estimateTravelMinutes(mode: Destination['mode'], metrics: RouteMetrics): number {
  const minutes =
    mode === 'walk' ? (metrics.distanceM / 1000 / WALK_SPEED_KMH) * 60 : metrics.durationSec / 60;
  return Math.max(1, Math.ceil(minutes - 1e-9));
}

/** OSRM profile for a travel mode: walking -> foot, everything else (drive, metro) -> driving. */
export function osrmProfile(mode: Destination['mode']): 'foot' | 'driving' {
  return mode === 'walk' ? 'foot' : 'driving';
}

export function buildOsrmUrl(
  baseUrl: string,
  profile: 'foot' | 'driving',
  from: LngLat,
  to: LngLat,
): string {
  const base = baseUrl.replace(/\/+$/, '');
  return (
    `${base}/route/v1/${profile}/${from[0]},${from[1]};${to[0]},${to[1]}` +
    '?overview=full&geometries=geojson'
  );
}

function round5(n: number): number {
  const f = 10 ** COORD_DECIMALS;
  return Math.round(n * f) / f;
}

function isLngLat(p: unknown): p is LngLat {
  return (
    Array.isArray(p) &&
    p.length >= 2 &&
    typeof p[0] === 'number' &&
    typeof p[1] === 'number' &&
    Number.isFinite(p[0]) &&
    Number.isFinite(p[1])
  );
}

function nearestIndex(coords: readonly LngLat[], target: LngLat, from = 0): number {
  let best = from;
  let bestKm = Infinity;
  for (let i = from; i < coords.length; i++) {
    const d = haversineKm(coords[i] as LngLat, target);
    if (d < bestKm) {
      bestKm = d;
      best = i;
    }
  }
  return best;
}

/**
 * Cuts the raw geometry to the vertices nearest the origin and the destination. OSRM routes to
 * the road nearest a coordinate, which for large sites (an airport) can mean driving past the
 * destination around its perimeter road and coming back; the stub added in `prepareRoute` then
 * connects the cut point straight to the marker.
 */
export function trimToEndpoints(
  coords: readonly LngLat[],
  origin: LngLat,
  destination: LngLat,
): LngLat[] {
  if (coords.length < 3) return [...coords];
  const start = nearestIndex(coords, origin);
  const end = nearestIndex(coords, destination, start);
  if (end - start < 1) return [...coords];
  return coords.slice(start, end + 1);
}

/**
 * Cleans a raw OSRM geometry: simplify, round to 5 decimals (~1 m), drop consecutive duplicates,
 * and make the line start exactly at `origin` and end exactly at `destination` (OSRM snaps both to
 * the nearest road, up to a few hundred meters away; the extra stub connects pin and marker).
 */
export function prepareRoute(
  coordinates: readonly LngLat[],
  origin: LngLat,
  destination: LngLat,
  toleranceMeters = DEFAULT_SIMPLIFY_TOLERANCE_M,
): LngLat[] {
  const simplified = simplifyLine(
    trimToEndpoints(coordinates, origin, destination),
    toleranceMeters,
  );
  const pts: LngLat[] = [origin, ...simplified, destination].map((p) => [
    round5(p[0]),
    round5(p[1]),
  ]);
  const out: LngLat[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
  }
  return out;
}

export interface FetchedRoute {
  route: LngLat[];
  metrics: RouteMetrics;
}

/** One OSRM request: a cleaned route plus the raw duration / distance. Throws on any failure. */
export async function fetchRoute(
  doFetch: FetchLike,
  baseUrl: string,
  dest: Pick<Destination, 'mode' | 'location'>,
  origin: LngLat,
  toleranceMeters = DEFAULT_SIMPLIFY_TOLERANCE_M,
): Promise<FetchedRoute> {
  const url = buildOsrmUrl(baseUrl, osrmProfile(dest.mode), origin, dest.location);
  const res = await doFetch(url, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: { 'User-Agent': USER_AGENT },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = (await res.json()) as {
    code?: string;
    message?: string;
    routes?: { duration?: number; distance?: number; geometry?: { coordinates?: unknown[] } }[];
  };
  if (body.code !== 'Ok') throw new Error(`OSRM code ${body.code ?? '?'} ${body.message ?? ''}`);
  const coords = body.routes?.[0]?.geometry?.coordinates;
  if (!Array.isArray(coords) || coords.length < 2 || !coords.every(isLngLat)) {
    throw new Error('response has no usable route geometry');
  }
  const best = body.routes?.[0];
  const route = prepareRoute(
    coords.map((c) => [(c as LngLat)[0], (c as LngLat)[1]] as LngLat),
    origin,
    dest.location,
    toleranceMeters,
  );
  const distanceM =
    typeof best?.distance === 'number' && Number.isFinite(best.distance)
      ? best.distance
      : lineLengthKm(route) * 1000;
  const durationSec =
    typeof best?.duration === 'number' && Number.isFinite(best.duration)
      ? best.duration
      : (distanceM / 1000 / 40) * 3600; // no duration in the response: assume 40 km/h
  return { route, metrics: { durationSec, distanceM } };
}

/**
 * Fills `route` for every connectivity destination that lacks one, using the OSRM HTTP API
 * (sequentially, to be gentle with the public demo server). Failures never throw: that
 * destination stays without a route (the scene draws an arc) and a warning is reported.
 */
export async function resolveRoutes<T extends { scenes: readonly Scene[] }>(
  spec: T,
  options: ResolveRoutesOptions = {},
): Promise<ResolveRoutesResult<T>> {
  const doFetch: FetchLike =
    options.fetch ?? ((input, init) => fetch(input, init) as ReturnType<FetchLike>);
  const baseUrl = options.baseUrl ?? DEFAULT_OSRM_BASE_URL;
  const tolerance = options.toleranceMeters ?? DEFAULT_SIMPLIFY_TOLERANCE_M;
  const warnings: RouteWarning[] = [];
  const details: RouteDetail[] = [];
  let resolved = 0;
  let skipped = 0;

  const scenes: Scene[] = [];
  for (const scene of spec.scenes) {
    if (scene.type !== 'connectivity') {
      scenes.push(scene);
      continue;
    }
    const destinations: Destination[] = [];
    for (const [i, dest] of scene.destinations.entries()) {
      if (dest.route) {
        skipped++;
        destinations.push(dest);
        continue;
      }
      try {
        const { route, metrics } = await fetchRoute(
          doFetch,
          baseUrl,
          dest,
          scene.origin,
          tolerance,
        );
        destinations.push({ ...dest, route });
        details.push({
          sceneId: scene.id,
          destinationIndex: i,
          destination: dest.name,
          mode: dest.mode,
          ...metrics,
          travelMinutes: estimateTravelMinutes(dest.mode, metrics),
        });
        resolved++;
      } catch (error) {
        warnings.push({
          sceneId: scene.id,
          destinationIndex: i,
          destination: dest.name,
          message: `Route not resolved (${error instanceof Error ? error.message : String(error)}); the scene will draw an arc`,
        });
        destinations.push(dest);
      }
    }
    scenes.push({ ...scene, destinations });
  }
  return { spec: { ...spec, scenes } as T, resolved, skipped, warnings, details };
}
