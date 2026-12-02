import {
  arcLine,
  easeInOut,
  haversineKm,
  lineLengthKm,
  lngLatToWorld,
  pointAlongLine,
  sliceLineByFraction,
  worldToLngLat,
} from '@geovideo/geo';
import type { CameraState } from '@geovideo/geo';
import type { Destination, LngLat, SceneOf } from '@geovideo/scene-spec';
import {
  averageOverLookahead,
  clamp01,
  getFitCenter,
  getFitZoom,
  smoothMin,
} from './camera-fit.js';

/**
 * Pure camera + timeline + label logic of the `connectivity` scene (no MapLibre / React), so it
 * can be unit-tested and every frame is deterministic.
 */

type ConnectivityScene = Pick<SceneOf<'connectivity'>, 'origin' | 'destinations'>;

/** Share of the scene taken by the intro (the origin pin drops). */
export const CONNECTIVITY_INTRO_FRACTION = 0.12;
/** Share of the scene at the end where everything is visible and nothing animates but the camera. */
export const CONNECTIVITY_HOLD_FRACTION = 0.15;
/** Next destination starts when the previous one has used this share of its segment... */
export const CONNECTIVITY_SEGMENT_OVERLAP = 0.25;
/** ...and the route of a segment is drawn during this first share of it (marker pops after). */
export const CONNECTIVITY_DRAW_SHARE = 0.7;
export const CONNECTIVITY_PITCH_START = 42;
export const CONNECTIVITY_PITCH_END = 36;
export const CONNECTIVITY_BEARING_START = -6;
/** Total camera rotation over the whole scene, degrees. */
export const CONNECTIVITY_BEARING_SWEEP = 14;
/** Never zoom in closer than this (a destination 100 m away must not fill the frame). */
export const CONNECTIVITY_MAX_ZOOM = 16.5;
/** Fit padding: more than the location scene, because info chips hang off the markers. */
export const CONNECTIVITY_FIT_PADDING_FRACTION = 0.14;
const LOOKAHEAD_FRAMES = 60;
const LOOKAHEAD_STEP = 4;
const SMOOTH_MIN_K = 0.5;
/** Curvature of the fallback arcs; the sign alternates so neighbouring arcs do not overlap. */
const ARC_CURVATURE = 0.18;
/** Average speeds (km/h) used to rank destinations that have no `travelMinutes`. */
const SPEED_KMH = { walk: 5, drive: 30, metro: 35 } as const;

export interface ConnectivityItem {
  destination: Destination;
  /** Index in the (unsorted) `scene.destinations`. */
  sourceIndex: number;
  /** Road geometry from the spec, or a curved arc when the destination has none. */
  route: LngLat[];
  /** True when `route` is the fallback arc. */
  isArc: boolean;
  /** Straight-line distance from the origin. */
  distanceKm: number;
  /** Length of `route`. */
  routeKm: number;
}

/** Travel time used to rank a destination: `travelMinutes` or an estimate from its distance. */
export function getRankMinutes(origin: LngLat, destination: Destination): number {
  if (destination.travelMinutes !== undefined) return destination.travelMinutes;
  const speed = SPEED_KMH[destination.mode ?? 'drive'];
  return (haversineKm(origin, destination.location) / speed) * 60;
}

/**
 * Destinations nearest-first: ascending `travelMinutes`; destinations without it are ranked by
 * the time their straight-line distance would take at the mode's average speed (so with no
 * minutes at all this is simply ascending distance). Stable for ties; the input is not mutated.
 */
export function orderDestinations(
  origin: LngLat,
  destinations: readonly Destination[],
): { destination: Destination; sourceIndex: number }[] {
  return destinations
    .map((destination, sourceIndex) => ({
      destination,
      sourceIndex,
      rank: getRankMinutes(origin, destination),
    }))
    .sort((a, b) => a.rank - b.rank || a.sourceIndex - b.sourceIndex)
    .map(({ destination, sourceIndex }) => ({ destination, sourceIndex }));
}

/** Ordered destinations with the geometry to draw (road route or fallback arc). */
export function getConnectivityPlan(scene: ConnectivityScene): ConnectivityItem[] {
  return orderDestinations(scene.origin, scene.destinations).map(
    ({ destination, sourceIndex }, order) => {
      const hasRoute = !!destination.route && destination.route.length >= 2;
      const route = hasRoute
        ? (destination.route as LngLat[])
        : arcLine(scene.origin, destination.location, {
            curvature: order % 2 === 0 ? ARC_CURVATURE : -ARC_CURVATURE,
            segments: 64,
          });
      return {
        destination,
        sourceIndex,
        route,
        isArc: !hasRoute,
        distanceKm: haversineKm(scene.origin, destination.location),
        routeKm: lineLengthKm(route),
      };
    },
  );
}

export interface ConnectivitySegment {
  /** Route starts to draw. */
  start: number;
  /** Route is complete; marker pops and the chip fades in from here. */
  drawEnd: number;
  /** End of the segment's own animation (marker + chip settled). */
  end: number;
}

export interface ConnectivityTimeline {
  total: number;
  /** First frame after the intro (the first route starts here). */
  introEnd: number;
  /** One staggered segment per destination, in reveal order. */
  segments: ConnectivitySegment[];
  /** First frame of the final hold (all segments are over). */
  holdStart: number;
}

export function getConnectivityTimeline(
  durationInFrames: number,
  destinationCount: number,
): ConnectivityTimeline {
  const total = Math.max(1, Math.round(durationInFrames));
  const n = Math.max(0, Math.floor(destinationCount));
  const introEnd = Math.min(total - 1, Math.round(total * CONNECTIVITY_INTRO_FRACTION));
  const holdStart = Math.max(
    introEnd,
    Math.min(total - 1, total - Math.round(total * CONNECTIVITY_HOLD_FRACTION)),
  );
  if (n === 0) return { total, introEnd, segments: [], holdStart: introEnd };
  const body = holdStart - introEnd;
  // n segments of length L, each starting after (1 - overlap) * L of the previous one.
  const len = body / (1 + (n - 1) * (1 - CONNECTIVITY_SEGMENT_OVERLAP));
  const stride = len * (1 - CONNECTIVITY_SEGMENT_OVERLAP);
  const segments = Array.from({ length: n }, (_, i) => {
    const start = Math.round(introEnd + i * stride);
    const end = i === n - 1 ? holdStart : Math.round(introEnd + i * stride + len);
    const drawEnd = Math.min(end, start + Math.max(1, Math.round(len * CONNECTIVITY_DRAW_SHARE)));
    return { start, drawEnd, end };
  });
  return { total, introEnd, segments, holdStart };
}

/** Eased (easeInOut) fraction of destination `index`'s route that is drawn at `frame`, 0..1. */
export function getRouteProgress(
  timeline: ConnectivityTimeline,
  index: number,
  frame: number,
): number {
  const seg = timeline.segments[index];
  if (!seg) return 0;
  const len = seg.drawEnd - seg.start;
  if (len <= 0) return frame >= seg.drawEnd ? 1 : 0;
  return easeInOut(clamp01((frame - seg.start) / len));
}

/** Opacity of the moving head dot: visible while drawing, fades out right after arriving. */
export function getHeadOpacity(
  timeline: ConnectivityTimeline,
  index: number,
  frame: number,
): number {
  const seg = timeline.segments[index];
  if (!seg || frame <= seg.start) return 0;
  if (frame < seg.drawEnd) return 1;
  return clamp01(1 - (frame - seg.drawEnd) / 6);
}

/** Scene-local frame at which the destination marker starts to pop in. */
export function getMarkerStartFrame(timeline: ConnectivityTimeline, index: number): number {
  return timeline.segments[index]?.drawEnd ?? timeline.total;
}

/** Info chip opacity: fades in shortly after the marker pops. */
export function getChipOpacity(
  timeline: ConnectivityTimeline,
  index: number,
  frame: number,
): number {
  const seg = timeline.segments[index];
  if (!seg) return 0;
  return clamp01((frame - seg.drawEnd - 3) / 10);
}

/** Scene-local frame at which the origin pin starts to drop. */
export function getConnectivityPinStartFrame(timeline: ConnectivityTimeline): number {
  return Math.round(timeline.introEnd * 0.1);
}

/** 0 -> 1 over the intro (clamped). */
export function getConnectivityIntroProgress(
  timeline: ConnectivityTimeline,
  frame: number,
): number {
  return timeline.introEnd <= 0 ? 1 : clamp01(frame / timeline.introEnd);
}

/** Position of the drawing head: the point at the eased progress along the route. */
export function getHeadPosition(item: ConnectivityItem, progress: number): LngLat {
  return pointAlongLine(item.route, progress) ?? item.destination.location;
}

/** The drawn part of a route (a >= 2 point line even at progress 0). */
export function getDrawnRoute(item: ConnectivityItem, progress: number): LngLat[] {
  return sliceLineByFraction(item.route, progress);
}

/**
 * Points that must be inside the frame at `frame`: the origin, the first destination (so the
 * opening shot frames the pair), and the drawn part of every route that has started (plus the
 * destination once it is revealed). The set only ever grows, so the fit only ever zooms out.
 */
export function getCameraTargets(
  plan: readonly ConnectivityItem[],
  timeline: ConnectivityTimeline,
  origin: LngLat,
  frame: number,
): LngLat[] {
  const pts: LngLat[] = [origin];
  plan.forEach((item, i) => {
    if (i === 0) pts.push(item.destination.location);
    const p = getRouteProgress(timeline, i, frame);
    if (p > 0) pts.push(...getDrawnRoute(item, p));
    if (frame >= getMarkerStartFrame(timeline, i)) pts.push(item.destination.location);
  });
  return pts;
}

function meanLngLat(points: readonly LngLat[]): LngLat {
  let x = 0;
  let y = 0;
  for (const p of points) {
    const w = lngLatToWorld(p, 0);
    x += w.x;
    y += w.y;
  }
  return worldToLngLat({ x: x / points.length, y: y / points.length }, 0);
}

/**
 * Camera for one frame. `width`/`height` MUST be the real video size in CSS pixels.
 * - Mercator, pitched ~40 deg, bearing drifting slowly over the scene.
 * - Frames the origin + first destination at the start and zooms out (and re-centers) so that
 *   everything revealed so far, including the route currently being drawn, fits with padding.
 * - Zoom and center are averaged over the next ~1.2 s, so the camera anticipates each long route
 *   instead of snapping; the result is then capped by the exact fit of the CURRENT frame (smooth
 *   min), so what is on screen always fits.
 */
export function getConnectivityCamera(
  scene: ConnectivityScene,
  frame: number,
  durationInFrames: number,
  width: number,
  height: number,
): CameraState {
  const plan = getConnectivityPlan(scene);
  const timeline = getConnectivityTimeline(durationInFrames, plan.length);
  const lastFrame = timeline.total - 1;
  const progressAt = (f: number) => (lastFrame <= 0 ? 1 : clamp01(f / lastFrame));
  const pitchAt = (f: number) =>
    CONNECTIVITY_PITCH_START +
    (CONNECTIVITY_PITCH_END - CONNECTIVITY_PITCH_START) * easeInOut(progressAt(f));
  const bearingAt = (f: number) =>
    CONNECTIVITY_BEARING_START + CONNECTIVITY_BEARING_SWEEP * progressAt(f);
  const padding = Math.min(width, height) * CONNECTIVITY_FIT_PADDING_FRACTION;

  const fitFor = (f: number, centerOverride?: LngLat) => {
    const pts = getCameraTargets(plan, timeline, scene.origin, f);
    const bearing = bearingAt(f);
    const center = centerOverride ?? getFitCenter(pts, bearing);
    const zoom = getFitZoom(pts, {
      center,
      bearing,
      pitch: pitchAt(f),
      width,
      height,
      padding,
      maxZoom: CONNECTIVITY_MAX_ZOOM,
    });
    return { center, zoom };
  };

  // Average of the upcoming fits (zoom: mean; center: mean in Mercator space).
  const centers: LngLat[] = [];
  const zoomAvg = averageOverLookahead(
    frame,
    lastFrame,
    (f) => {
      const fit = fitFor(f);
      centers.push(fit.center);
      return fit.zoom;
    },
    LOOKAHEAD_FRAMES,
    LOOKAHEAD_STEP,
  );
  const center = meanLngLat(centers);
  const fitNow = fitFor(frame, center).zoom;
  const zoom = Math.min(CONNECTIVITY_MAX_ZOOM, smoothMin(zoomAvg, fitNow, SMOOTH_MIN_K));
  return { center, zoom, bearing: bearingAt(frame), pitch: pitchAt(frame) };
}

// ---------------------------------------------------------------------------------------------
// Label text (Vietnamese)

const MODE_LABEL = { drive: 'ô tô', walk: 'đi bộ', metro: 'metro' } as const;

/** "ô tô", "đi bộ", "metro" (undefined mode -> empty string). */
export function formatTravelMode(mode: Destination['mode']): string {
  return mode ? MODE_LABEL[mode] : '';
}

/** "5 phút", "1 giờ", "1 giờ 5 phút" (minutes are rounded to whole minutes). */
export function formatMinutes(minutes: number): string {
  const total = Math.max(1, Math.round(minutes));
  if (total < 60) return `${total} phút`;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m === 0 ? `${h} giờ` : `${h} giờ ${m} phút`;
}

/** "850 m", "1,2 km", "13 km" (Vietnamese decimal comma). */
export function formatDistance(km: number): string {
  if (km < 1) return `${Math.max(10, Math.round(km * 100) * 10)} m`;
  const rounded = Math.round(km * 10) / 10;
  return `${String(rounded).replace('.', ',')} km`;
}

/**
 * Second line of a destination chip: "5 phút · đi bộ", "20 phút · ô tô", "12 phút · metro".
 * Without `travelMinutes` the straight-line distance replaces the time ("6,2 km · ô tô"); without
 * a mode the " · mode" part is omitted.
 */
export function formatTravelLabel(
  origin: LngLat,
  destination: Pick<Destination, 'location' | 'travelMinutes' | 'mode'>,
): string {
  const first =
    destination.travelMinutes !== undefined
      ? formatMinutes(destination.travelMinutes)
      : formatDistance(haversineKm(origin, destination.location));
  const mode = formatTravelMode(destination.mode);
  return mode ? `${first} · ${mode}` : first;
}
