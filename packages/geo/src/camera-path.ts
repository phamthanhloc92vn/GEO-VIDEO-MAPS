import type { CameraKeyframe, LngLat } from '@geovideo/scene-spec';
import { applyEasing } from './easing.js';
import { createFlyTo } from './flyto.js';
import { lngLatToWorld, shortestLngDelta, wrapLng, worldToLngLat } from './mercator.js';
import { DEFAULT_TILE_SIZE } from './types.js';
import type { CameraState } from './types.js';

export interface SampleCameraOptions {
  /** Viewport width used by `flyTo` segments. Default 1280. */
  viewportWidth?: number;
  /** flyTo curvature. Default 1.42. */
  rho?: number;
  tileSize?: number;
}

const DEFAULT_VIEWPORT_WIDTH = 1280;

function stateOf(k: CameraKeyframe): CameraState {
  return { center: [k.center[0], k.center[1]], zoom: k.zoom, bearing: k.bearing, pitch: k.pitch };
}

function lerp(a: number, b: number, e: number): number {
  return a + (b - a) * e;
}

/** Interpolate bearings along the shortest arc; result in [-180, 180]. */
function lerpBearing(a: number, b: number, e: number): number {
  const r = a + shortestLngDelta(a, b) * e;
  return r > 180 ? r - 360 : r < -180 ? r + 360 : r;
}

/**
 * Sample the camera at normalized scene time `t` (0..1) from parsed, `at`-sorted keyframes.
 * - t before the first keyframe -> first state; after the last -> last; one keyframe -> constant.
 * - Between kf[i] and kf[i+1]: u = (t - at_i) / (at_{i+1} - at_i), eased by kf[i+1].easing.
 *   Equal `at` values jump to the later keyframe.
 * - `flyTo`: center+zoom via van Wijk flyTo with easeInOut applied to the path progress;
 *   bearing/pitch use the same eased progress. Zoom is clamped to [0, 22].
 * - Others: center lerped in Mercator world space (not raw degrees, shortest across the
 *   antimeridian); zoom linear (already logarithmic); bearing along the shortest arc; pitch linear.
 * Deterministic and stateless.
 */
export function sampleCamera(
  keyframes: readonly CameraKeyframe[],
  t: number,
  options: SampleCameraOptions = {},
): CameraState {
  const first = keyframes[0];
  const last = keyframes[keyframes.length - 1];
  if (!first || !last) throw new Error('sampleCamera: keyframes must not be empty');
  if (!(t > first.at)) return stateOf(first);
  if (t >= last.at) return stateOf(last);

  // Last index j-1 with at <= t; the segment is [j-1, j]. Equal `at` resolves to the later one.
  let j = 1;
  while (j < keyframes.length - 1 && (keyframes[j] as CameraKeyframe).at <= t) j++;
  const a = keyframes[j - 1] as CameraKeyframe;
  const b = keyframes[j] as CameraKeyframe;

  const u = (t - a.at) / (b.at - a.at);
  const e = applyEasing(b.easing, u);
  if (e <= 0) return stateOf(a);
  if (e >= 1) return stateOf(b);

  const bearing = lerpBearing(a.bearing, b.bearing, e);
  const pitch = lerp(a.pitch, b.pitch, e);
  const tileSize = options.tileSize ?? DEFAULT_TILE_SIZE;

  if (b.easing === 'flyTo') {
    const fly = createFlyTo(
      { center: a.center, zoom: a.zoom },
      { center: b.center, zoom: b.zoom },
      {
        viewportWidth: options.viewportWidth ?? DEFAULT_VIEWPORT_WIDTH,
        ...(options.rho !== undefined ? { rho: options.rho } : {}),
        tileSize,
      },
    );
    const cz = fly(e);
    return { center: cz.center, zoom: Math.max(0, Math.min(22, cz.zoom)), bearing, pitch };
  }

  const wa = lngLatToWorld(a.center, 0, tileSize);
  const wb = lngLatToWorld(b.center, 0, tileSize);
  const dx = (shortestLngDelta(a.center[0], b.center[0]) / 360) * tileSize;
  const [lng, lat] = worldToLngLat({ x: wa.x + dx * e, y: lerp(wa.y, wb.y, e) }, 0, tileSize);
  return { center: [wrapLng(lng), lat], zoom: lerp(a.zoom, b.zoom, e), bearing, pitch };
}

export interface GlobeZoomOptions {
  /** Starting zoom (whole-globe view). Default 1.5. */
  startZoom?: number;
  /** Zoom at the end of the fly-in. Default 15. */
  endZoom?: number;
  /** Final pitch in degrees. Default 45. */
  endPitch?: number;
  /** Final bearing in degrees. Default -20. */
  endBearing?: number;
  /** Start center offset [dLng, dLat] relative to the target. Default [-35, 10]. */
  startOffset?: [number, number];
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Default `globe_zoom_in` camera, three keyframes (all inside CameraKeyframeSchema ranges):
 * 1. at 0: whole-globe view (zoom 1.5), centered 35 deg west / 10 deg north of the target so the
 *    globe visibly travels, bearing 0, pitch 0.
 * 2. at 0.85: `flyTo` the target at the end zoom (15), already reaching 80% of the final pitch
 *    and half of the final bearing so tilt and rotation build up during the dive.
 * 3. at 1: `easeOut` settle at the same center/zoom, finishing pitch 45 and bearing -20.
 */
export function defaultGlobeZoomKeyframes(
  target: LngLat,
  opts: GlobeZoomOptions = {},
): CameraKeyframe[] {
  const startZoom = clamp(opts.startZoom ?? 1.5, 0, 22);
  const endZoom = clamp(opts.endZoom ?? 15, 0, 22);
  const endPitch = clamp(opts.endPitch ?? 45, 0, 85);
  const endBearing = clamp(opts.endBearing ?? -20, -180, 180);
  const [dLng, dLat] = opts.startOffset ?? [-35, 10];
  const start: LngLat = [wrapLng(target[0] + dLng), clamp(target[1] + dLat, -80, 80)];
  return [
    { at: 0, center: start, zoom: startZoom, bearing: 0, pitch: 0, easing: 'linear' },
    {
      at: 0.85,
      center: [target[0], target[1]],
      zoom: endZoom,
      bearing: endBearing * 0.5,
      pitch: endPitch * 0.8,
      easing: 'flyTo',
    },
    {
      at: 1,
      center: [target[0], target[1]],
      zoom: endZoom,
      bearing: endBearing,
      pitch: endPitch,
      easing: 'easeOut',
    },
  ];
}
