import type { LngLat } from '@geovideo/scene-spec';
import { haversineKm } from './distance.js';
import { lngLatToWorld, worldToLngLat } from './mercator.js';

/**
 * Pure polyline utilities (routes between an origin and a destination). Coordinates are
 * [lng, lat]; lengths are great-circle (haversine) sums; inputs are never mutated.
 */

const DEG = Math.PI / 180;
const EARTH_RADIUS_M = 6371008.8;

function clamp01(t: number): number {
  return Number.isNaN(t) ? 0 : t < 0 ? 0 : t > 1 ? 1 : t;
}

function copy(p: LngLat): LngLat {
  return [p[0], p[1]];
}

/** Total length of the polyline in kilometers (0 for fewer than 2 points). */
export function lineLengthKm(coords: readonly LngLat[]): number {
  let sum = 0;
  for (let i = 1; i < coords.length; i++) {
    sum += haversineKm(coords[i - 1] as LngLat, coords[i] as LngLat);
  }
  return sum;
}

/**
 * Finds the segment containing the point at distance `t * total` and the local fraction in it.
 * Zero-length segments are skipped, so duplicate points never produce NaN. Returns null when the
 * whole line has length 0.
 */
function locate(
  coords: readonly LngLat[],
  t: number,
): { index: number; local: number; atEnd: boolean } | null {
  const lengths: number[] = [];
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    const len = haversineKm(coords[i - 1] as LngLat, coords[i] as LngLat);
    lengths.push(len);
    total += len;
  }
  if (total <= 0) return null;
  const tc = clamp01(t);
  if (tc >= 1) return { index: lengths.length - 1, local: 1, atEnd: true };
  const target = tc * total;
  let acc = 0;
  for (let i = 0; i < lengths.length; i++) {
    const len = lengths[i] as number;
    if (len > 0 && acc + len >= target) {
      return { index: i, local: Math.min(1, Math.max(0, (target - acc) / len)), atEnd: false };
    }
    acc += len;
  }
  return { index: lengths.length - 1, local: 1, atEnd: true };
}

function lerp(a: LngLat, b: LngLat, f: number): LngLat {
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
}

/**
 * The part of the polyline from its start up to fraction `t` (0..1, clamped) of its TOTAL
 * length; the last point is interpolated inside its segment. With >= 2 input points the result
 * always has >= 2 points (`t = 0` gives a zero-length line at the start, usable as a GeoJSON
 * LineString); a single point gives that point, an empty list gives an empty list. A line whose
 * length is 0 (all points equal) gives its first two points.
 */
export function sliceLineByFraction(coords: readonly LngLat[], t: number): LngLat[] {
  if (coords.length === 0) return [];
  const first = coords[0] as LngLat;
  if (coords.length === 1) return [copy(first)];
  const loc = locate(coords, t);
  if (!loc) return [copy(first), copy(first)];
  if (loc.atEnd) return coords.map(copy);
  const head = coords.slice(0, loc.index + 1).map(copy);
  head.push(lerp(coords[loc.index] as LngLat, coords[loc.index + 1] as LngLat, loc.local));
  return head;
}

/** The point at fraction `t` (0..1, clamped) of the total length; `null` for an empty line. */
export function pointAlongLine(coords: readonly LngLat[], t: number): LngLat | null {
  if (coords.length === 0) return null;
  const first = coords[0] as LngLat;
  if (coords.length === 1) return copy(first);
  const loc = locate(coords, t);
  if (!loc) return copy(first);
  if (loc.atEnd) return copy(coords[coords.length - 1] as LngLat);
  return lerp(coords[loc.index] as LngLat, coords[loc.index + 1] as LngLat, loc.local);
}

/**
 * Douglas-Peucker simplification with a tolerance in meters (distances measured on a local
 * equirectangular plane around the line's mean latitude). First and last points are always kept;
 * output points are a subset of the input, in order.
 */
export function simplifyLine(coords: readonly LngLat[], toleranceMeters: number): LngLat[] {
  const n = coords.length;
  if (n <= 2 || !(toleranceMeters > 0)) return coords.map(copy);
  const meanLat = coords.reduce((s, c) => s + c[1], 0) / n;
  const kx = EARTH_RADIUS_M * DEG * Math.cos(meanLat * DEG);
  const ky = EARTH_RADIUS_M * DEG;
  const xs = coords.map((c) => c[0] * kx);
  const ys = coords.map((c) => c[1] * ky);

  const distToSegment = (i: number, a: number, b: number): number => {
    const dx = (xs[b] as number) - (xs[a] as number);
    const dy = (ys[b] as number) - (ys[a] as number);
    const px = (xs[i] as number) - (xs[a] as number);
    const py = (ys[i] as number) - (ys[a] as number);
    const len2 = dx * dx + dy * dy;
    const f = len2 === 0 ? 0 : Math.max(0, Math.min(1, (px * dx + py * dy) / len2));
    return Math.hypot(px - f * dx, py - f * dy);
  };

  const keep = new Array<boolean>(n).fill(false);
  keep[0] = true;
  keep[n - 1] = true;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop() as [number, number];
    let worst = -1;
    let worstDist = toleranceMeters;
    for (let i = a + 1; i < b; i++) {
      const d = distToSegment(i, a, b);
      if (d > worstDist) {
        worstDist = d;
        worst = i;
      }
    }
    if (worst >= 0) {
      keep[worst] = true;
      stack.push([a, worst], [worst, b]);
    }
  }
  return coords.filter((_, i) => keep[i]).map(copy);
}

export interface ArcLineOptions {
  /**
   * Bow of the arc as a share of the chord length (control point offset from the chord midpoint,
   * in Web Mercator space). Positive bows to the right of the direction of travel on a north-up
   * map, negative to the left. Default 0.2; 0 gives a straight line.
   */
  curvature?: number;
  /** Number of segments (the result has `segments + 1` points). Default 48, minimum 1. */
  segments?: number;
}

/**
 * Gentle curved line from `from` to `to` (quadratic Bezier in Web Mercator space), the fallback
 * when a destination has no road `route`. Endpoints are exact; identical endpoints give a
 * degenerate line of repeated points.
 */
export function arcLine(from: LngLat, to: LngLat, options: ArcLineOptions = {}): LngLat[] {
  const curvature = options.curvature ?? 0.2;
  const segments = Math.max(1, Math.floor(options.segments ?? 48));
  const a = lngLatToWorld(from, 0);
  const b = lngLatToWorld(to, 0);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  // Rotating (dx, dy) by +90 deg in screen space (y down) points to the RIGHT of travel.
  const cx = (a.x + b.x) / 2 - dy * curvature;
  const cy = (a.y + b.y) / 2 + dx * curvature;
  const out: LngLat[] = [copy(from)];
  for (let i = 1; i < segments; i++) {
    const s = i / segments;
    const u = 1 - s;
    const x = u * u * a.x + 2 * u * s * cx + s * s * b.x;
    const y = u * u * a.y + 2 * u * s * cy + s * s * b.y;
    out.push(worldToLngLat({ x, y }, 0));
  }
  out.push(copy(to));
  return out;
}
