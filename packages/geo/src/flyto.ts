import type { LngLat } from '@geovideo/scene-spec';
import { lngLatToWorld, shortestLngDelta, wrapLng, worldToLngLat } from './mercator.js';
import { DEFAULT_TILE_SIZE } from './types.js';
import type { CenterZoom } from './types.js';

export interface FlyToOptions {
  /** Curvature of the zoom-out/in path. 1.42 matches MapLibre/Mapbox. Default 1.42. */
  rho?: number;
  /** Viewport width in px: the visible "window" w0 in the van Wijk model. */
  viewportWidth: number;
  tileSize?: number;
}

const cosh = (x: number): number => (Math.exp(x) + Math.exp(-x)) / 2;
const sinh = (x: number): number => (Math.exp(x) - Math.exp(-x)) / 2;
const tanh = (x: number): number => {
  const e = Math.exp(2 * x);
  return Number.isFinite(e) ? (e - 1) / (e + 1) : 1;
};

/**
 * Smooth, efficient zoom+pan interpolation (van Wijk & Nuij 2003), the same algorithm as
 * MapLibre/Mapbox `flyTo`. Returns `f(t)`, t in [0,1] being normalized progress along the path
 * (s = t * S where S is the path length), so t=0 and t=1 return exactly `from` and `to`.
 *
 * Math (world pixels at the start zoom; w0 = viewportWidth, w1 = w0 / 2^(dz), u1 = pan distance):
 *   b(i) = (w1^2 - w0^2 +/- rho^4 u1^2) / (2 w_i rho^2 u1)   (+ for i=0, - for i=1)
 *   r(i) = ln(sqrt(b^2 + 1) - b),  S = (r1 - r0) / rho
 *   w(s) = cosh(r0) / cosh(r0 + rho s)                          -> zoom = from.zoom - log2(w(s))
 *   u(s) = w0 (cosh(r0) tanh(r0 + rho s) - sinh(r0)) / (rho^2 u1) -> position = lerp(from, to, u)
 * Degenerate cases (u1 ~ 0): pure zoom (linear in zoom) or constant. Longitude takes the
 * shortest way across the antimeridian. The zoom may dip below both endpoints (even below 0
 * for very long pans); callers clamp if they need to.
 */
export function createFlyTo(
  from: CenterZoom,
  to: CenterZoom,
  options: FlyToOptions,
): (t: number) => CenterZoom {
  const rho = options.rho ?? 1.42;
  const tileSize = options.tileSize ?? DEFAULT_TILE_SIZE;
  const w0 = options.viewportWidth;
  const dz = to.zoom - from.zoom;
  const w1 = w0 / Math.pow(2, dz);

  const a = lngLatToWorld(from.center, from.zoom, tileSize);
  const size = tileSize * Math.pow(2, from.zoom);
  const b = lngLatToWorld(to.center, from.zoom, tileSize);
  // Shortest way across the antimeridian.
  const dx = (shortestLngDelta(from.center[0], to.center[0]) / 360) * size;
  const dy = b.y - a.y;
  const u1 = Math.hypot(dx, dy);

  const toCenter = (u: number): LngLat => {
    const [lng, lat] = worldToLngLat({ x: a.x + dx * u, y: a.y + dy * u }, from.zoom, tileSize);
    return [wrapLng(lng), lat];
  };

  const endpoint = (t: number): CenterZoom | null => {
    if (!(t > 0)) return { center: [from.center[0], from.center[1]], zoom: from.zoom };
    if (t >= 1) return { center: [to.center[0], to.center[1]], zoom: to.zoom };
    return null;
  };

  const straight = (t: number): CenterZoom => {
    const e = endpoint(t);
    if (e) return e;
    return {
      center: u1 < 1e-6 ? [from.center[0], from.center[1]] : toCenter(t),
      zoom: from.zoom + dz * t,
    };
  };

  // Same center (pure zoom / no motion), or unusable viewport.
  if (u1 < 1e-6 || !Number.isFinite(u1) || !(w0 > 0)) return straight;

  const rho2 = rho * rho;
  const bAt = (i: 0 | 1): number => {
    const wi = i === 0 ? w0 : w1;
    const sign = i === 0 ? 1 : -1;
    return (w1 * w1 - w0 * w0 + sign * rho2 * rho2 * u1 * u1) / (2 * wi * rho2 * u1);
  };
  const r = (i: 0 | 1): number => {
    const bi = bAt(i);
    return Math.log(Math.sqrt(bi * bi + 1) - bi);
  };
  const r0 = r(0);
  const r1 = r(1);
  const S = (r1 - r0) / rho;
  if (!Number.isFinite(S)) return straight;
  const cosh0 = cosh(r0);
  const sinh0 = sinh(r0);

  return (t) => {
    const e = endpoint(t);
    if (e) return e;
    const s = t * S;
    const w = cosh0 / cosh(r0 + rho * s);
    const u = (w0 * ((cosh0 * tanh(r0 + rho * s) - sinh0) / rho2)) / u1;
    return { center: toCenter(u), zoom: from.zoom - Math.log2(w) };
  };
}
