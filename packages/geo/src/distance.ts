import type { LngLat } from '@geovideo/scene-spec';
import { lngLatToWorld, MAX_LATITUDE, wrapLng, worldToLngLat } from './mercator.js';
import { DEFAULT_TILE_SIZE } from './types.js';
import type { BBox, CenterZoom, Viewport } from './types.js';

/** Mean Earth radius in km (IUGG). */
export const EARTH_RADIUS_KM = 6371.0088;
const DEG = Math.PI / 180;

/** Great-circle distance in kilometers. */
export function haversineKm(a: LngLat, b: LngLat): number {
  const dLat = (b[1] - a[1]) * DEG;
  const dLng = (b[0] - a[0]) * DEG;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * DEG) * Math.cos(b[1] * DEG) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial great-circle bearing from `a` to `b`, degrees clockwise from north in [0, 360). */
export function bearingDeg(a: LngLat, b: LngLat): number {
  const lat1 = a[1] * DEG;
  const lat2 = b[1] * DEG;
  const dLng = (b[0] - a[0]) * DEG;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (((Math.atan2(y, x) / DEG) % 360) + 360) % 360;
}

/** Point reached from `origin` travelling `distanceKm` along the great circle at `bearing`. */
export function destinationPoint(origin: LngLat, distanceKm: number, bearing: number): LngLat {
  const delta = distanceKm / EARTH_RADIUS_KM;
  const theta = bearing * DEG;
  const lat1 = origin[1] * DEG;
  const lng1 = origin[0] * DEG;
  const sinLat2 =
    Math.sin(lat1) * Math.cos(delta) + Math.cos(lat1) * Math.sin(delta) * Math.cos(theta);
  const lat2 = Math.asin(Math.max(-1, Math.min(1, sinLat2)));
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(theta) * Math.sin(delta) * Math.cos(lat1),
      Math.cos(delta) - Math.sin(lat1) * sinLat2,
    );
  return [wrapLng(lng2 / DEG), lat2 / DEG];
}

/**
 * Closed ring approximating a geodesic circle (for "showRadiusKm" rings).
 * Returns `steps + 1` positions; the last is a copy of the first. Vertices run clockwise
 * from north (bearing 0, 360/steps, ...).
 */
export function circlePolygon(center: LngLat, radiusKm: number, steps = 64): LngLat[] {
  const n = Math.max(3, Math.floor(steps));
  const ring: LngLat[] = [];
  for (let i = 0; i < n; i++) {
    ring.push(destinationPoint(center, radiusKm, (360 * i) / n));
  }
  const first = ring[0] as LngLat;
  ring.push([first[0], first[1]]);
  return ring;
}

/**
 * Bounding box of points (plain min/max; does not handle sets spanning the antimeridian).
 * Throws on an empty list.
 */
export function bbox(points: readonly LngLat[]): BBox {
  if (points.length === 0) throw new Error('bbox: points must not be empty');
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const [lng, lat] of points) {
    if (lng < west) west = lng;
    if (lng > east) east = lng;
    if (lat < south) south = lat;
    if (lat > north) north = lat;
  }
  return { west, south, east, north };
}

export interface FitBoundsOptions {
  tileSize?: number;
  /** Upper zoom limit, which also applies to degenerate (zero-size) boxes. Default 22. */
  maxZoom?: number;
}

/**
 * Center and (fractional) zoom so the whole box fits in the viewport with `paddingPx`
 * on every side. Mercator-correct (the center is the Mercator midpoint, not the mean latitude).
 * Zoom is clamped to [0, maxZoom].
 */
export function fitBounds(
  box: BBox,
  viewport: Viewport,
  paddingPx = 0,
  options: FitBoundsOptions = {},
): CenterZoom {
  const tileSize = options.tileSize ?? DEFAULT_TILE_SIZE;
  const maxZoom = options.maxZoom ?? 22;
  const nw = lngLatToWorld([box.west, Math.min(MAX_LATITUDE, box.north)], 0, tileSize);
  const se = lngLatToWorld([box.east, Math.max(-MAX_LATITUDE, box.south)], 0, tileSize);
  const spanX = se.x - nw.x;
  const spanY = se.y - nw.y;
  const availW = Math.max(1, viewport.width - 2 * paddingPx);
  const availH = Math.max(1, viewport.height - 2 * paddingPx);
  const zx = spanX > 0 ? Math.log2(availW / spanX) : Infinity;
  const zy = spanY > 0 ? Math.log2(availH / spanY) : Infinity;
  const zoom = Math.max(0, Math.min(maxZoom, zx, zy));
  const mid = worldToLngLat({ x: (nw.x + se.x) / 2, y: (nw.y + se.y) / 2 }, 0, tileSize);
  return { center: [mid[0], mid[1]], zoom };
}
