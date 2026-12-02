import { easeInOut, easeOut } from '@geovideo/geo';
import type { CameraState } from '@geovideo/geo';
import type { SceneOf } from '@geovideo/scene-spec';
import {
  MAX_ZOOM,
  averageOverLookahead,
  clamp01,
  getRingFitZoom,
  smoothMin,
} from './camera-fit.js';

// The pitch-aware fit helpers live in camera-fit.ts (shared with the connectivity camera);
// re-exported here because this module has always been their public home.
export { FIT_LOOKAHEAD_FRAMES, FIT_PADDING_FRACTION, getRingFitZoom } from './camera-fit.js';

/**
 * Pure camera + timeline logic of the `location_highlight` scene (no MapLibre / React), so that
 * it can be unit-tested and every frame is deterministic.
 */

type LocationScene = Pick<SceneOf<'location_highlight'>, 'center' | 'zoom' | 'showRadiusKm'>;

/** Share of the scene taken by the intro (pin drop + boundary reveal) when rings exist. */
export const INTRO_FRACTION = 0.27;
/** Share of the scene at the end during which nothing grows any more (final hold). */
export const HOLD_FRACTION = 0.15;
/** Intro share used when there are no rings (the rest is a slow orbit). */
export const INTRO_FRACTION_NO_RINGS = 0.3;
/** The intro starts this many zoom levels closer than `scene.zoom` and eases out to it. */
export const INTRO_ZOOM_OFFSET = 0.6;
export const PITCH_START = 48;
export const PITCH_END = 42;
export const BEARING_START = -10;
/** Total camera rotation over the whole scene, degrees. */
export const BEARING_SWEEP = 24;
/** Zoom levels over which `min(base, fit)` is blended smoothly (the result never exceeds the min). */
const SMOOTH_MIN_K = 0.8;

export interface LocationTimeline {
  total: number;
  /** First frame after the intro (rings start growing here). */
  introEnd: number;
  /** One growth segment per radius ring (frames `start`..`end`, ring is complete at `end`). */
  rings: { start: number; end: number }[];
  /** First frame of the final hold (equals `introEnd` when there are no rings). */
  holdStart: number;
}

export function getLocationTimeline(
  durationInFrames: number,
  radiiCount: number,
): LocationTimeline {
  const total = Math.max(1, Math.round(durationInFrames));
  const n = Math.max(0, Math.floor(radiiCount));
  if (n === 0) {
    const introEnd = Math.min(total - 1, Math.round(total * INTRO_FRACTION_NO_RINGS));
    return { total, introEnd, rings: [], holdStart: introEnd };
  }
  const introEnd = Math.min(total - 1, Math.round(total * INTRO_FRACTION));
  const holdStart = Math.max(
    introEnd,
    Math.min(total - 1, total - Math.round(total * HOLD_FRACTION)),
  );
  const seg = (holdStart - introEnd) / n;
  const rings = Array.from({ length: n }, (_, i) => ({
    start: Math.round(introEnd + i * seg),
    end: Math.round(introEnd + (i + 1) * seg),
  }));
  return { total, introEnd, rings, holdStart };
}

/** Positive, distinct radii, ascending; the input array is never mutated. */
export function getSortedRadiiKm(scene: Pick<LocationScene, 'showRadiusKm'>): number[] {
  return [...new Set(scene.showRadiusKm ?? [])].filter((r) => r > 0).sort((a, b) => a - b);
}

/** Linear progress of a ring's growth segment, clamped to [0, 1]. */
export function getRingProgress(timeline: LocationTimeline, index: number, frame: number): number {
  const seg = timeline.rings[index];
  if (!seg) return 0;
  const len = seg.end - seg.start;
  if (len <= 0) return frame >= seg.end ? 1 : 0;
  return clamp01((frame - seg.start) / len);
}

/** Animated radius of ring `index`: grows from 0 to `targetKm` with ease-out. */
export function getRingRadiusKm(
  timeline: LocationTimeline,
  index: number,
  targetKm: number,
  frame: number,
): number {
  return targetKm * easeOut(getRingProgress(timeline, index, frame));
}

/** Label opacity of ring `index`: fades in over the last part of its growth segment. */
export function getRingLabelOpacity(
  timeline: LocationTimeline,
  index: number,
  frame: number,
): number {
  const seg = timeline.rings[index];
  if (!seg) return 0;
  const len = Math.max(1, seg.end - seg.start);
  return clamp01((frame - (seg.start + len * 0.6)) / (len * 0.3));
}

export interface RingState {
  targetKm: number;
  radiusKm: number;
  labelOpacity: number;
}

export function getRingStates(
  scene: Pick<LocationScene, 'showRadiusKm'>,
  frame: number,
  durationInFrames: number,
): RingState[] {
  const radii = getSortedRadiiKm(scene);
  const timeline = getLocationTimeline(durationInFrames, radii.length);
  return radii.map((targetKm, i) => ({
    targetKm,
    radiusKm: getRingRadiusKm(timeline, i, targetKm, frame),
    labelOpacity: getRingLabelOpacity(timeline, i, frame),
  }));
}

/** 0 -> 1 over the intro (clamped). */
export function getIntroProgress(timeline: LocationTimeline, frame: number): number {
  return timeline.introEnd <= 0 ? 1 : clamp01(frame / timeline.introEnd);
}

/** Scene-local frame at which the pin starts to drop. */
export function getLocationPinStartFrame(timeline: LocationTimeline): number {
  return Math.round(timeline.introEnd * 0.08);
}

/** "1 km", "3 km", "1,5 km" (Vietnamese decimal comma). */
export function formatRadiusLabel(km: number): string {
  const rounded = Math.round(km * 100) / 100;
  return `${String(rounded).replace('.', ',')} km`;
}

/** Geographic bearing of the ring point where a label sits: bottom-right of the screen. */
export function getLabelBearing(cameraBearing: number): number {
  return cameraBearing + 140;
}

/** Radius (km) the camera must contain at `frame`; 0 while no ring has started growing. */
function getCameraRadiusKm(radii: number[], timeline: LocationTimeline, frame: number): number {
  // The previous ring's radius blended towards the growing one with the SAME easing as the ring
  // (so camera radius >= ring radius at every frame); monotonic non-decreasing over the scene.
  let camRadius = 0;
  for (let i = 0; i < radii.length; i++) {
    const prev = i === 0 ? 0 : (radii[i - 1] as number);
    const e = easeOut(getRingProgress(timeline, i, frame));
    if (e > 0) camRadius = prev + ((radii[i] as number) - prev) * e;
  }
  return camRadius;
}

/**
 * Camera for one frame. `width`/`height` MUST be the real video size in CSS pixels.
 * - Intro: starts `INTRO_ZOOM_OFFSET` closer than `scene.zoom`, eases out to it.
 * - Rings: zooms out so the currently-growing (and every older) ring fits; never zooms in. The
 *   fit zoom is averaged over the next `FIT_LOOKAHEAD_FRAMES` frames, so the camera anticipates
 *   each ring (smooth, no snap at segment starts) and, because the raw fit zoom only ever
 *   decreases, the result is never above the raw fit (the ring always fits).
 * - Whole scene: slow continuous bearing rotation and a slight pitch relaxation.
 */
export function getLocationCamera(
  scene: LocationScene,
  frame: number,
  durationInFrames: number,
  width: number,
  height: number,
): CameraState {
  const radii = getSortedRadiiKm(scene);
  const timeline = getLocationTimeline(durationInFrames, radii.length);
  const progress = timeline.total <= 1 ? 1 : clamp01(frame / (timeline.total - 1));
  const lastFrame = timeline.total - 1;

  const pitchAt = (f: number) => {
    const p = lastFrame <= 0 ? 1 : clamp01(f / lastFrame);
    return PITCH_START + (PITCH_END - PITCH_START) * easeInOut(p);
  };
  const pitch = pitchAt(frame);
  const bearing = BEARING_START + BEARING_SWEEP * progress;

  const introOffset = INTRO_ZOOM_OFFSET * (1 - easeInOut(getIntroProgress(timeline, frame)));
  const baseZoom = Math.min(MAX_ZOOM, scene.zoom + introOffset);

  let zoom = baseZoom;
  if (radii.length > 0) {
    // Cap high enough that smoothMin(base, cap) == base (needs a gap >= SMOOTH_MIN_K).
    const cap = Math.min(MAX_ZOOM, scene.zoom + INTRO_ZOOM_OFFSET + 2 * SMOOTH_MIN_K);
    const fitAvg = averageOverLookahead(frame, lastFrame, (f) => {
      const r = getCameraRadiusKm(radii, timeline, f);
      return r > 0
        ? Math.min(cap, getRingFitZoom(scene.center, r, width, height, pitchAt(f)))
        : cap;
    });
    zoom = smoothMin(baseZoom, fitAvg, SMOOTH_MIN_K);
  }
  return { center: [scene.center[0], scene.center[1]], zoom, bearing, pitch };
}
