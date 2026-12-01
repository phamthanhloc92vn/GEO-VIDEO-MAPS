import type { LngLat } from '@geovideo/scene-spec';
import { DEFAULT_TILE_SIZE } from './types.js';
import type { Point, Viewport } from './types.js';

/** Maximum latitude representable in Web Mercator (EPSG:3857). */
export const MAX_LATITUDE = 85.051129;
/** Equatorial circumference of the sphere used by Web Mercator, in meters. */
export const EARTH_CIRCUMFERENCE_M = 40075016.68557849;

const DEG = Math.PI / 180;

/** Normalize a longitude to [-180, 180]. Values already inside the range are returned untouched. */
export function wrapLng(lng: number): number {
  if (lng >= -180 && lng <= 180) return lng;
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}

/**
 * Signed shortest angular difference `b - a` in degrees, in [-180, 180).
 * e.g. `shortestLngDelta(170, -170) === 20` (crosses the antimeridian).
 * Also usable for bearings.
 */
export function shortestLngDelta(a: number, b: number): number {
  return ((((b - a + 540) % 360) + 360) % 360) - 180;
}

function clampLat(lat: number): number {
  return Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, lat));
}

/** Size in pixels of the whole world at `zoom`. */
export function worldSize(zoom: number, tileSize: number = DEFAULT_TILE_SIZE): number {
  return tileSize * Math.pow(2, zoom);
}

/**
 * Project [lng, lat] to world pixel coordinates (origin top-left of the world, y down).
 * Latitude is clamped to +-85.051129. Longitude is NOT wrapped, so x may fall outside
 * [0, worldSize] for |lng| > 180 (keeps interpolation continuous).
 */
export function lngLatToWorld(
  point: LngLat,
  zoom: number,
  tileSize: number = DEFAULT_TILE_SIZE,
): Point {
  const size = worldSize(zoom, tileSize);
  const lat = clampLat(point[1]) * DEG;
  const x = ((point[0] + 180) / 360) * size;
  const y = (0.5 - Math.log(Math.tan(Math.PI / 4 + lat / 2)) / (2 * Math.PI)) * size;
  return { x, y };
}

/** Inverse of {@link lngLatToWorld}. Longitude is not wrapped; latitude is within +-85.051129. */
export function worldToLngLat(
  p: Point,
  zoom: number,
  tileSize: number = DEFAULT_TILE_SIZE,
): LngLat {
  const size = worldSize(zoom, tileSize);
  const lng = (p.x / size) * 360 - 180;
  const lat = (2 * Math.atan(Math.exp((0.5 - p.y / size) * 2 * Math.PI)) - Math.PI / 2) / DEG;
  return [lng, clampLat(lat)];
}

/** Camera used for the 2D screen projection. */
export interface ProjectionCamera {
  center: LngLat;
  zoom: number;
  /** Degrees clockwise from north that points "up" on screen. Default 0. */
  bearing?: number;
  /**
   * Accepted for convenience but IGNORED: the 2D projection only supports pitch 0.
   * Perspective (pitched) projection is handled by the renderer (MapLibre).
   */
  pitch?: number;
}

/**
 * Project a coordinate to screen pixels. Convention: origin top-left, x right, y down,
 * the viewport center is the camera center, and bearing is clockwise (the bearing direction
 * points up on screen, as in MapLibre: bearing 90 puts east at the top). Pitch is ignored
 * (see {@link ProjectionCamera}). Longitude differences take the shortest path across the
 * antimeridian.
 */
export function lngLatToScreen(
  point: LngLat,
  camera: ProjectionCamera,
  viewport: Viewport,
  tileSize: number = DEFAULT_TILE_SIZE,
): Point {
  const size = worldSize(camera.zoom, tileSize);
  const c = lngLatToWorld(camera.center, camera.zoom, tileSize);
  const p = lngLatToWorld(point, camera.zoom, tileSize);
  const dx = (shortestLngDelta(camera.center[0], point[0]) / 360) * size;
  const dy = p.y - c.y;
  const b = (camera.bearing ?? 0) * DEG;
  const cos = Math.cos(b);
  const sin = Math.sin(b);
  return {
    x: viewport.width / 2 + dx * cos + dy * sin,
    y: viewport.height / 2 - dx * sin + dy * cos,
  };
}

/** Inverse of {@link lngLatToScreen}. Returned longitude is wrapped to [-180, 180]. */
export function screenToLngLat(
  point: Point,
  camera: ProjectionCamera,
  viewport: Viewport,
  tileSize: number = DEFAULT_TILE_SIZE,
): LngLat {
  const c = lngLatToWorld(camera.center, camera.zoom, tileSize);
  const sx = point.x - viewport.width / 2;
  const sy = point.y - viewport.height / 2;
  const b = (camera.bearing ?? 0) * DEG;
  const cos = Math.cos(b);
  const sin = Math.sin(b);
  const dx = sx * cos - sy * sin;
  const dy = sx * sin + sy * cos;
  const [lng, lat] = worldToLngLat({ x: c.x + dx, y: c.y + dy }, camera.zoom, tileSize);
  return [wrapLng(lng), lat];
}

/** Ground resolution in meters per pixel at a latitude and zoom. */
export function metersPerPixel(
  lat: number,
  zoom: number,
  tileSize: number = DEFAULT_TILE_SIZE,
): number {
  return (Math.cos(clampLat(lat) * DEG) * EARTH_CIRCUMFERENCE_M) / worldSize(zoom, tileSize);
}
