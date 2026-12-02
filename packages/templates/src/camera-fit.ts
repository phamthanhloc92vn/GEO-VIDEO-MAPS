import { bbox, circlePolygon, fitBounds, lngLatToWorld, worldToLngLat } from '@geovideo/geo';
import type { LngLat } from '@geovideo/scene-spec';

/**
 * Pure helpers shared by the map scene cameras (`location-camera`, `connectivity-camera`): a
 * pitch- and bearing-aware "fit these points in the viewport" solver, a smooth minimum and the
 * lookahead averaging that makes zoom-outs anticipate what is about to be revealed.
 * No React / MapLibre here, so everything is unit-testable and deterministic.
 */

/** Fit padding as a share of min(width, height). */
export const FIT_PADDING_FRACTION = 0.1;
export const MAX_ZOOM = 22;
/** The fit zoom is averaged over this many upcoming frames (anticipation + smoothing). */
export const FIT_LOOKAHEAD_FRAMES = 24;
export const FIT_LOOKAHEAD_STEP = 2;

const DEG = Math.PI / 180;

export function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

/**
 * Smooth minimum of `a` and `b` over a blend range `k` (same units). Always `<= min(a, b)`, so a
 * zoom limit that is blended with it is never exceeded; equals `min` when `|a - b| >= k`.
 */
export function smoothMin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/**
 * Mean of `sample(f)` over `f = frame, frame + step, ... , frame + frames` (clamped to
 * `lastFrame`). For a quantity that only ever decreases (a zoom limit) the mean is never above
 * the value at `frame`, so it keeps the current content in view while easing in early.
 */
export function averageOverLookahead(
  frame: number,
  lastFrame: number,
  sample: (f: number) => number,
  frames: number = FIT_LOOKAHEAD_FRAMES,
  step: number = FIT_LOOKAHEAD_STEP,
): number {
  let sum = 0;
  let count = 0;
  for (let k = 0; k <= frames; k += step) {
    sum += sample(Math.min(lastFrame, frame + k));
    count++;
  }
  return sum / count;
}

/** MapLibre's camera distance: 0.5 / tan(fov / 2) * height, with the default fov of 36.87 deg. */
function cameraDistance(height: number): number {
  return 1.5 * height;
}

export interface FitView {
  /** Where the camera looks (the screen center). */
  center: LngLat;
  bearing: number;
  pitch: number;
  width: number;
  height: number;
  /** Padding in px on every side; default `FIT_PADDING_FRACTION * min(width, height)`. */
  padding?: number;
  maxZoom?: number;
}

/** World (Web Mercator at zoom 0, y down) offsets of `points` from `center`, in the screen frame. */
function toScreenFrame(
  points: readonly LngLat[],
  center: LngLat,
  bearing: number,
): { right: number; up: number }[] {
  const c = lngLatToWorld(center, 0);
  const b = bearing * DEG;
  const cos = Math.cos(b);
  const sin = Math.sin(b);
  return points.map((p) => {
    const w = lngLatToWorld(p, 0);
    const dx = w.x - c.x;
    const dy = w.y - c.y;
    // Same convention as lngLatToScreen: bearing points "up", rotation is clockwise.
    return { right: dx * cos + dy * sin, up: -(-dx * sin + dy * cos) };
  });
}

/**
 * Screen offset (px from the viewport center, x right, y UP) of a ground point of a camera
 * with the given pitch, MapLibre style: `right`/`up` are the ground offsets in screen-frame px
 * (at the current zoom). Returns null for points behind the camera.
 */
export function projectGroundPoint(
  right: number,
  up: number,
  pitchDeg: number,
  height: number,
): { x: number; y: number } | null {
  const p = pitchDeg * DEG;
  const dist = cameraDistance(height);
  const depth = dist + up * Math.sin(p);
  if (depth <= 1e-6) return null;
  const k = dist / depth;
  return { x: right * k, y: up * Math.cos(p) * k };
}

/**
 * Camera center that centers the bounding box of `points` as seen by a camera with the given
 * bearing (the box is measured along the rotated screen axes, in Web Mercator space).
 */
export function getFitCenter(points: readonly LngLat[], bearing: number): LngLat {
  if (points.length === 0) throw new Error('getFitCenter: points must not be empty');
  const first = points[0] as LngLat;
  const ref = lngLatToWorld(first, 0);
  const rel = toScreenFrame(points, first, bearing);
  let minR = Infinity;
  let maxR = -Infinity;
  let minU = Infinity;
  let maxU = -Infinity;
  for (const p of rel) {
    if (p.right < minR) minR = p.right;
    if (p.right > maxR) maxR = p.right;
    if (p.up < minU) minU = p.up;
    if (p.up > maxU) maxU = p.up;
  }
  const r = (minR + maxR) / 2;
  const u = (minU + maxU) / 2;
  const b = bearing * DEG;
  // Inverse of toScreenFrame (up is the negated "down" axis).
  const dx = r * Math.cos(b) - -u * Math.sin(b);
  const dy = r * Math.sin(b) + -u * Math.cos(b);
  return worldToLngLat({ x: ref.x + dx, y: ref.y + dy }, 0);
}

/**
 * Highest zoom at which every point is inside the viewport (minus padding) for a camera looking
 * at `view.center` with `view.bearing` and `view.pitch`. Exact for MapLibre's perspective camera
 * (ground points that fall behind the camera count as outside). Returns `maxZoom` when the points
 * fit at any zoom (e.g. a single point at the center) and 0 when nothing fits.
 */
export function getFitZoom(points: readonly LngLat[], view: FitView): number {
  const maxZoom = view.maxZoom ?? MAX_ZOOM;
  const pad = view.padding ?? Math.min(view.width, view.height) * FIT_PADDING_FRACTION;
  const limitX = Math.max(1, view.width / 2 - pad);
  const limitY = Math.max(1, view.height / 2 - pad);
  const rel = toScreenFrame(points, view.center, view.bearing);
  const fits = (zoom: number): boolean => {
    const s = 2 ** zoom;
    for (const p of rel) {
      const q = projectGroundPoint(p.right * s, p.up * s, view.pitch, view.height);
      if (!q || Math.abs(q.x) > limitX || Math.abs(q.y) > limitY) return false;
    }
    return true;
  };
  if (fits(maxZoom)) return maxZoom;
  if (!fits(0)) return 0;
  let lo = 0;
  let hi = maxZoom;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

/**
 * Highest zoom at which a ring of `radiusKm` around the center still fits the viewport (with
 * padding), given the camera pitch. Uses `fitBounds` for the width and a pitch-aware effective
 * height: with a tilted camera the near edge of the circle reaches the bottom of the screen
 * earlier than the far edge reaches the top, but later than a flat map would suggest.
 *
 * This is the rotation-invariant special case (a circle looks the same at any bearing) with a
 * cheap, monotone-in-pitch formulation that the location scene's tests pin down; for arbitrary
 * point sets use {@link getFitZoom}.
 */
export function getRingFitZoom(
  center: LngLat,
  radiusKm: number,
  width: number,
  height: number,
  pitchDeg: number,
): number {
  const pad = Math.min(width, height) * FIT_PADDING_FRACTION;
  const box = bbox(circlePolygon(center, radiusKm, 16));
  // Largest ground distance d (px, from the screen center) whose NEAR edge stays inside.
  const camDist = cameraDistance(height);
  const pitch = pitchDeg * DEG;
  const camH = camDist * Math.cos(pitch);
  const camBack = camDist * Math.sin(pitch);
  const nearOffset = (d: number) => {
    const angleBelowHorizon = Math.atan2(camH, camBack - d);
    return camDist * Math.tan(angleBelowHorizon - (Math.PI / 2 - pitch));
  };
  const limit = height / 2 - pad;
  let lo = 0;
  let hi = height * 2;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (mid < camBack - 1 && nearOffset(mid) <= limit) lo = mid;
    else hi = mid;
  }
  const effHeight = Math.min(height, 2 * lo + 2 * pad);
  return fitBounds(box, { width, height: effHeight }, pad, { maxZoom: MAX_ZOOM }).zoom;
}
