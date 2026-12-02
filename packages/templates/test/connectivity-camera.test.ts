import { describe, expect, it } from 'vitest';
import { haversineKm, lngLatToWorld, sliceLineByFraction } from '@geovideo/geo';
import type { LngLat } from '@geovideo/scene-spec';
import type { Destination } from '@geovideo/scene-spec';
import { exampleSpec } from '@geovideo/scene-spec';
import { projectGroundPoint } from '../src/camera-fit.js';
import {
  CONNECTIVITY_DRAW_SHARE,
  CONNECTIVITY_HOLD_FRACTION,
  CONNECTIVITY_INTRO_FRACTION,
  CONNECTIVITY_MAX_ZOOM,
  CONNECTIVITY_PITCH_END,
  CONNECTIVITY_PITCH_START,
  formatDistance,
  formatMinutes,
  formatTravelLabel,
  formatTravelMode,
  getCameraTargets,
  getChipOpacity,
  getConnectivityCamera,
  getConnectivityPlan,
  getConnectivityTimeline,
  getDrawnRoute,
  getHeadOpacity,
  getHeadPosition,
  getMarkerStartFrame,
  getRankMinutes,
  getRouteProgress,
  orderDestinations,
} from '../src/connectivity-camera.js';

const found = exampleSpec.scenes.find((s) => s.type === 'connectivity');
if (!found || found.type !== 'connectivity') throw new Error('example needs a connectivity scene');
const SCENE = found;
const ORIGIN = SCENE.origin;
const D = Math.round(SCENE.durationSec * 30); // 12 s @ 30 fps
const SIZES = [
  { name: '1920x1080', w: 1920, h: 1080 },
  { name: '1080x1920', w: 1080, h: 1920 },
];

function dest(partial: Partial<Destination> & { name: string }): Destination {
  return {
    location: [ORIGIN[0] + 0.01, ORIGIN[1]],
    category: 'other',
    ...partial,
  };
}

/** Screen position (px from center, y up) of a lng/lat for a camera, using the exact projection. */
function toScreen(
  p: LngLat,
  cam: { center: LngLat; zoom: number; bearing: number; pitch: number },
  h: number,
) {
  const c = lngLatToWorld(cam.center, 0);
  const w = lngLatToWorld(p, 0);
  const s = 2 ** cam.zoom;
  const b = (cam.bearing * Math.PI) / 180;
  const dx = (w.x - c.x) * s;
  const dy = (w.y - c.y) * s;
  const right = dx * Math.cos(b) + dy * Math.sin(b);
  const up = -(-dx * Math.sin(b) + dy * Math.cos(b));
  return projectGroundPoint(right, up, cam.pitch, h);
}

describe('orderDestinations', () => {
  it('sorts by ascending travelMinutes and does not mutate the input', () => {
    const input = [...SCENE.destinations];
    const before = JSON.stringify(input);
    const ordered = orderDestinations(ORIGIN, input);
    expect(JSON.stringify(input)).toBe(before);
    expect(ordered.map((o) => o.destination.travelMinutes)).toEqual([5, 8, 20, 35]);
    expect(ordered.map((o) => o.destination.category)).toEqual([
      'metro',
      'hospital',
      'mall',
      'airport',
    ]);
    expect(ordered.map((o) => o.sourceIndex)).toEqual([0, 2, 1, 3]);
  });

  it('falls back to distance when minutes are missing (consistent total order)', () => {
    const near = dest({ name: 'near', location: [ORIGIN[0] + 0.005, ORIGIN[1]] });
    const far = dest({ name: 'far', location: [ORIGIN[0] + 0.05, ORIGIN[1]] });
    const mid = dest({ name: 'mid', location: [ORIGIN[0] + 0.02, ORIGIN[1]] });
    expect(orderDestinations(ORIGIN, [far, near, mid]).map((o) => o.destination.name)).toEqual([
      'near',
      'mid',
      'far',
    ]);
  });

  it('mixes given minutes with estimated ones and keeps ties stable', () => {
    const a = dest({ name: 'a', travelMinutes: 10 });
    const b = dest({ name: 'b', travelMinutes: 10 });
    const c = dest({ name: 'c', location: [ORIGIN[0] + 0.0005, ORIGIN[1]] }); // ~55 m: ~0.1 min
    expect(orderDestinations(ORIGIN, [a, b, c]).map((o) => o.destination.name)).toEqual([
      'c',
      'a',
      'b',
    ]);
    expect(getRankMinutes(ORIGIN, a)).toBe(10);
    expect(getRankMinutes(ORIGIN, c)).toBeLessThan(1);
  });
});

describe('getConnectivityPlan', () => {
  it('uses the spec route when present and an arc otherwise', () => {
    const withRoute = dest({
      name: 'r',
      travelMinutes: 3,
      route: [ORIGIN, [ORIGIN[0] + 0.005, ORIGIN[1] + 0.002], [ORIGIN[0] + 0.01, ORIGIN[1]]],
    });
    const without = dest({ name: 'x', travelMinutes: 9 });
    const plan = getConnectivityPlan({ origin: ORIGIN, destinations: [without, withRoute] });
    expect(plan.map((p) => p.destination.name)).toEqual(['r', 'x']);
    expect(plan[0]?.isArc).toBe(false);
    expect(plan[0]?.route).toHaveLength(3);
    expect(plan[1]?.isArc).toBe(true);
    expect(plan[1]?.route.length).toBeGreaterThan(10);
    expect(plan[1]?.route[0]).toEqual(ORIGIN);
    expect(plan[1]?.route.at(-1)).toEqual(without.location);
    for (const p of plan) {
      expect(p.routeKm).toBeGreaterThanOrEqual(p.distanceKm * 0.99);
    }
  });

  it('draws arcs of neighbouring destinations on opposite sides', () => {
    const a = dest({ name: 'a', travelMinutes: 1, location: [ORIGIN[0] + 0.05, ORIGIN[1]] });
    const b = dest({ name: 'b', travelMinutes: 2, location: [ORIGIN[0] + 0.05, ORIGIN[1]] });
    const plan = getConnectivityPlan({ origin: ORIGIN, destinations: [a, b] });
    const midLat = (i: number) => plan[i]!.route[Math.floor(plan[i]!.route.length / 2)]![1];
    expect(midLat(0)).toBeLessThan(ORIGIN[1]);
    expect(midLat(1)).toBeGreaterThan(ORIGIN[1]);
  });
});

describe('getConnectivityTimeline', () => {
  it('has an intro, one overlapping segment per destination and a final hold', () => {
    const t = getConnectivityTimeline(D, 4);
    expect(t.total).toBe(D);
    expect(t.introEnd / D).toBeCloseTo(CONNECTIVITY_INTRO_FRACTION, 1);
    expect((D - t.holdStart) / D).toBeCloseTo(CONNECTIVITY_HOLD_FRACTION, 1);
    expect(t.segments).toHaveLength(4);
    expect(t.segments[0]?.start).toBe(t.introEnd);
    expect(t.segments[3]?.end).toBe(t.holdStart);
    t.segments.forEach((s, i) => {
      expect(s.drawEnd).toBeGreaterThan(s.start);
      expect(s.end).toBeGreaterThanOrEqual(s.drawEnd);
      expect((s.drawEnd - s.start) / (s.end - s.start)).toBeCloseTo(CONNECTIVITY_DRAW_SHARE, 1);
      if (i > 0) {
        const prev = t.segments[i - 1]!;
        expect(s.start).toBeGreaterThan(prev.start); // staggered
        expect(s.start).toBeLessThan(prev.end); // overlapping
        expect(s.end).toBeGreaterThan(prev.end);
        expect(s.start).toBeGreaterThanOrEqual(prev.drawEnd - 1); // next route starts after prev arrived (+-1)
      }
    });
  });

  it('handles 0, 1 and many destinations and tiny durations', () => {
    expect(getConnectivityTimeline(D, 0).segments).toEqual([]);
    const one = getConnectivityTimeline(D, 1);
    expect(one.segments[0]?.start).toBe(one.introEnd);
    expect(one.segments[0]?.end).toBe(one.holdStart);
    const many = getConnectivityTimeline(D, 9);
    expect(many.segments).toHaveLength(9);
    for (let i = 1; i < 9; i++) {
      expect(many.segments[i]!.start).toBeGreaterThanOrEqual(many.segments[i - 1]!.start);
    }
    for (const total of [1, 2, 5, 12]) {
      const t = getConnectivityTimeline(total, 4);
      expect(t.introEnd).toBeLessThanOrEqual(total - 1);
      expect(t.holdStart).toBeLessThanOrEqual(total - 1);
      for (const s of t.segments) {
        expect(s.start).toBeLessThanOrEqual(s.drawEnd);
        expect(s.drawEnd).toBeLessThanOrEqual(s.end);
      }
    }
  });
});

describe('route progress, head and chip', () => {
  const t = getConnectivityTimeline(D, 4);
  const seg = t.segments[1]!;

  it('route progress is 0 before, 1 after, eased and monotone in between', () => {
    expect(getRouteProgress(t, 1, seg.start)).toBe(0);
    expect(getRouteProgress(t, 1, seg.start - 10)).toBe(0);
    expect(getRouteProgress(t, 1, seg.drawEnd)).toBe(1);
    expect(getRouteProgress(t, 1, D - 1)).toBe(1);
    expect(getRouteProgress(t, 9, 50)).toBe(0);
    let prev = -1;
    for (let f = seg.start; f <= seg.drawEnd; f++) {
      const p = getRouteProgress(t, 1, f);
      expect(p).toBeGreaterThanOrEqual(prev);
      prev = p;
    }
    // ease in-out: slow start, fast middle
    const q = getRouteProgress(t, 1, seg.start + (seg.drawEnd - seg.start) * 0.25);
    expect(q).toBeLessThan(0.25);
  });

  it('head dot shows only while drawing, then fades out', () => {
    expect(getHeadOpacity(t, 1, seg.start)).toBe(0);
    expect(getHeadOpacity(t, 1, seg.start + 2)).toBe(1);
    expect(getHeadOpacity(t, 1, seg.drawEnd - 1)).toBe(1);
    expect(getHeadOpacity(t, 1, seg.drawEnd + 3)).toBeGreaterThan(0);
    expect(getHeadOpacity(t, 1, seg.drawEnd + 3)).toBeLessThan(1);
    expect(getHeadOpacity(t, 1, seg.drawEnd + 10)).toBe(0);
  });

  it('marker pops when the route is complete and the chip fades in after it', () => {
    expect(getMarkerStartFrame(t, 1)).toBe(seg.drawEnd);
    expect(getChipOpacity(t, 1, seg.drawEnd)).toBe(0);
    expect(getChipOpacity(t, 1, seg.drawEnd + 8)).toBeGreaterThan(0);
    expect(getChipOpacity(t, 1, seg.drawEnd + 13)).toBe(1);
    expect(getChipOpacity(t, 1, D - 1)).toBe(1);
    // every chip is fully visible before the hold ends
    for (let i = 0; i < 4; i++) expect(getChipOpacity(t, i, D - 1)).toBe(1);
    // the very last chip completes before the end of the scene
    expect(t.segments[3]!.drawEnd + 13).toBeLessThanOrEqual(D - 1);
  });

  it('head position and drawn route follow the progress along the route', () => {
    const plan = getConnectivityPlan(SCENE);
    const item = plan[3]!;
    expect(getHeadPosition(item, 0)).toEqual(item.route[0]);
    expect(getHeadPosition(item, 1)).toEqual(item.route.at(-1));
    const drawn = getDrawnRoute(item, 0.5);
    expect(drawn.length).toBeGreaterThanOrEqual(2);
    expect(drawn[0]).toEqual(item.route[0]);
    expect(drawn.at(-1)).toEqual(getHeadPosition(item, 0.5));
    expect(getDrawnRoute(item, 1)).toEqual(item.route);
    expect(sliceLineByFraction(item.route, 0.5)).toEqual(drawn);
  });

  it('camera targets only ever grow', () => {
    const plan = getConnectivityPlan(SCENE);
    let prev: LngLat[] = [];
    for (let f = 0; f < D; f += 3) {
      const pts = getCameraTargets(plan, t, ORIGIN, f);
      expect(pts.length).toBeGreaterThanOrEqual(prev.length);
      prev = pts;
    }
    const first = getCameraTargets(plan, t, ORIGIN, 0);
    expect(first).toContainEqual(ORIGIN);
    expect(first).toContainEqual(plan[0]!.destination.location);
  });
});

describe('getConnectivityCamera', () => {
  it('is deterministic and does not mutate the scene', () => {
    const before = JSON.stringify(SCENE);
    for (const f of [0, 1, 77, 200, D - 1]) {
      expect(getConnectivityCamera(SCENE, f, D, 1920, 1080)).toEqual(
        getConnectivityCamera(SCENE, f, D, 1920, 1080),
      );
    }
    expect(JSON.stringify(SCENE)).toBe(before);
  });

  it('gives the same camera regardless of the destinations order in the spec', () => {
    const shuffled = { ...SCENE, destinations: [...SCENE.destinations].reverse() };
    for (const f of [0, 150, D - 1]) {
      expect(getConnectivityCamera(shuffled, f, D, 1920, 1080)).toEqual(
        getConnectivityCamera(SCENE, f, D, 1920, 1080),
      );
    }
  });

  it('is pitched around 35-45 degrees and drifts the bearing slowly', () => {
    const a = getConnectivityCamera(SCENE, 0, D, 1920, 1080);
    const b = getConnectivityCamera(SCENE, D - 1, D, 1920, 1080);
    expect(a.pitch).toBeCloseTo(CONNECTIVITY_PITCH_START, 6);
    expect(b.pitch).toBeCloseTo(CONNECTIVITY_PITCH_END, 6);
    for (const c of [a, b]) {
      expect(c.pitch).toBeGreaterThanOrEqual(35);
      expect(c.pitch).toBeLessThanOrEqual(45);
    }
    expect(b.bearing - a.bearing).toBeGreaterThan(5);
    expect(b.bearing - a.bearing).toBeLessThan(25);
  });

  for (const { name, w, h } of SIZES) {
    describe(name, () => {
      const cams = Array.from({ length: D }, (_, f) => getConnectivityCamera(SCENE, f, D, w, h));
      const plan = getConnectivityPlan(SCENE);
      const t = getConnectivityTimeline(D, plan.length);

      it('starts framing the origin and the first destination', () => {
        const c = cams[0]!;
        const first = plan[0]!.destination.location;
        expect(c.zoom).toBeLessThanOrEqual(CONNECTIVITY_MAX_ZOOM);
        for (const p of [ORIGIN, first]) {
          const q = toScreen(p, c, h)!;
          expect(Math.abs(q.x)).toBeLessThanOrEqual(w / 2);
          expect(Math.abs(q.y)).toBeLessThanOrEqual(h / 2);
        }
        // the pair is roughly centered, not the origin locked at the screen center
        const mid: LngLat = [(ORIGIN[0] + first[0]) / 2, (ORIGIN[1] + first[1]) / 2];
        expect(haversineKm(c.center, mid)).toBeLessThan(0.3);
      });

      it('is continuous: tiny steps in zoom, center, bearing and pitch', () => {
        for (let f = 1; f < D; f++) {
          const a = cams[f - 1]!;
          const b = cams[f]!;
          expect(Math.abs(b.zoom - a.zoom)).toBeLessThan(0.05);
          expect(Math.abs(b.bearing - a.bearing)).toBeLessThan(0.2);
          expect(Math.abs(b.pitch - a.pitch)).toBeLessThan(0.2);
          // center moves less than 2.5% of the visible width per frame
          const mpp = (156543.03 * Math.cos((a.center[1] * Math.PI) / 180)) / 2 ** (a.zoom + 1);
          expect(haversineKm(a.center, b.center) * 1000).toBeLessThan(mpp * w * 0.025);
          for (const v of [b.zoom, b.center[0], b.center[1]]) expect(Number.isFinite(v)).toBe(true);
        }
      });

      it('zooms out as destinations are revealed (never meaningfully zooms back in)', () => {
        for (let f = 1; f < D; f++) {
          expect(cams[f]!.zoom).toBeLessThanOrEqual(cams[f - 1]!.zoom + 0.01);
        }
        expect(cams[D - 1]!.zoom).toBeLessThan(cams[0]!.zoom - 1);
        // the last (farthest) segment is where most of the zoom-out happens
        expect(cams[t.segments[3]!.drawEnd]!.zoom).toBeLessThan(cams[t.segments[2]!.drawEnd]!.zoom);
      });

      it('moves its center toward the fitted box (away from the origin) as it zooms out', () => {
        const startDist = haversineKm(cams[0]!.center, ORIGIN);
        const endDist = haversineKm(cams[D - 1]!.center, ORIGIN);
        expect(endDist).toBeGreaterThan(startDist + 1); // the airport is ~13 km to the west
      });

      it('keeps everything revealed so far inside the frame at every frame', () => {
        for (let f = 0; f < D; f++) {
          const c = cams[f]!;
          const pts = getCameraTargets(plan, t, ORIGIN, f);
          for (const p of pts) {
            const q = toScreen(p, c, h);
            expect(q).not.toBeNull();
            expect(Math.abs(q!.x)).toBeLessThanOrEqual(w / 2 + 0.5);
            expect(Math.abs(q!.y)).toBeLessThanOrEqual(h / 2 + 0.5);
          }
        }
      });

      it('the final frame contains the origin and all destinations with margin', () => {
        const c = cams[D - 1]!;
        const margin = Math.min(w, h) * 0.1;
        for (const p of [ORIGIN, ...SCENE.destinations.map((d) => d.location)]) {
          const q = toScreen(p, c, h)!;
          expect(Math.abs(q.x)).toBeLessThanOrEqual(w / 2 - margin);
          expect(Math.abs(q.y)).toBeLessThanOrEqual(h / 2 - margin);
        }
        // not absurdly zoomed out either
        expect(c.zoom).toBeGreaterThan(w > h ? 12 : 11);
      });
    });
  }

  it('works for a single destination, no minutes, a tiny scene and a 0-destination scene', () => {
    const one = { origin: ORIGIN, destinations: [dest({ name: 'only' })] };
    for (const f of [0, 10, 59]) {
      const c = getConnectivityCamera(one, f, 60, 1920, 1080);
      expect(Number.isFinite(c.zoom) && Number.isFinite(c.center[0])).toBe(true);
    }
    expect(Number.isFinite(getConnectivityCamera(SCENE, 0, 1, 1920, 1080).zoom)).toBe(true);
    // a destination ~100 m away does not zoom in absurdly
    const close = {
      origin: ORIGIN,
      destinations: [dest({ name: 'c', location: [ORIGIN[0] + 0.001, ORIGIN[1]] })],
    };
    expect(getConnectivityCamera(close, 0, 60, 1920, 1080).zoom).toBeLessThanOrEqual(
      CONNECTIVITY_MAX_ZOOM,
    );
    const none = getConnectivityCamera({ origin: ORIGIN, destinations: [] }, 5, 60, 1920, 1080);
    expect(haversineKm(none.center, ORIGIN)).toBeLessThan(0.001);
  });
});

describe('label text', () => {
  const d = (partial: Partial<Destination>): Destination =>
    dest({ name: 'x', location: [ORIGIN[0] + 0.0556, ORIGIN[1]], ...partial });

  it('names the travel modes in Vietnamese', () => {
    expect(formatTravelMode('walk')).toBe('đi bộ');
    expect(formatTravelMode('drive')).toBe('ô tô');
    expect(formatTravelMode('metro')).toBe('metro');
    expect(formatTravelMode(undefined)).toBe('');
  });

  it('formats minutes', () => {
    expect(formatMinutes(5)).toBe('5 phút');
    expect(formatMinutes(4.6)).toBe('5 phút');
    expect(formatMinutes(0.2)).toBe('1 phút');
    expect(formatMinutes(60)).toBe('1 giờ');
    expect(formatMinutes(75)).toBe('1 giờ 15 phút');
  });

  it('formats distances with a decimal comma', () => {
    expect(formatDistance(6.2)).toBe('6,2 km');
    expect(formatDistance(13)).toBe('13 km');
    expect(formatDistance(1)).toBe('1 km');
    expect(formatDistance(0.85)).toBe('850 m');
    expect(formatDistance(0.004)).toBe('10 m');
  });

  it('builds the chip info line', () => {
    expect(formatTravelLabel(ORIGIN, d({ travelMinutes: 5, mode: 'walk' }))).toBe('5 phút · đi bộ');
    expect(formatTravelLabel(ORIGIN, d({ travelMinutes: 20, mode: 'drive' }))).toBe(
      '20 phút · ô tô',
    );
    expect(formatTravelLabel(ORIGIN, d({ travelMinutes: 12, mode: 'metro' }))).toBe(
      '12 phút · metro',
    );
    expect(formatTravelLabel(ORIGIN, d({ travelMinutes: 8 }))).toBe('8 phút');
  });

  it('falls back to the straight-line distance when minutes are missing', () => {
    const label = formatTravelLabel(ORIGIN, d({ mode: 'drive' }));
    expect(label).toMatch(/^6,\d km · ô tô$/);
    expect(formatTravelLabel(ORIGIN, d({}))).toMatch(/^6,\d km$/);
  });

  it('labels the example destinations as the brief expects', () => {
    const labels = orderDestinations(ORIGIN, SCENE.destinations).map((o) =>
      formatTravelLabel(ORIGIN, o.destination),
    );
    expect(labels).toEqual(['5 phút · đi bộ', '8 phút · ô tô', '20 phút · ô tô', '35 phút · ô tô']);
  });
});
