import { describe, expect, it } from 'vitest';
import { bbox, circlePolygon, fitBounds } from '@geovideo/geo';
import {
  HOLD_FRACTION,
  INTRO_ZOOM_OFFSET,
  PITCH_END,
  PITCH_START,
  formatRadiusLabel,
  getIntroProgress,
  getLabelBearing,
  getLocationCamera,
  getLocationTimeline,
  getRingFitZoom,
  getRingLabelOpacity,
  getRingProgress,
  getRingRadiusKm,
  getRingStates,
  getSortedRadiiKm,
} from '../src/location-camera.js';

const CENTER: [number, number] = [106.7655, 10.8467];
const D = 270; // 9 s @ 30 fps
const SIZES = [
  { name: '1920x1080', w: 1920, h: 1080 },
  { name: '1080x1920', w: 1080, h: 1920 },
];

function scene(showRadiusKm?: number[]) {
  return { center: CENTER, zoom: 15.5, ...(showRadiusKm ? { showRadiusKm } : {}) };
}

describe('getLocationTimeline', () => {
  it('splits the scene into intro, one segment per ring and a final hold', () => {
    const t = getLocationTimeline(D, 3);
    expect(t.total).toBe(D);
    expect(t.introEnd).toBeGreaterThanOrEqual(Math.round(D * 0.25));
    expect(t.introEnd).toBeLessThanOrEqual(Math.round(D * 0.3));
    expect(t.rings).toHaveLength(3);
    expect(t.rings[0]?.start).toBe(t.introEnd);
    expect(t.rings[2]?.end).toBe(t.holdStart);
    for (let i = 1; i < 3; i++) expect(t.rings[i]?.start).toBe(t.rings[i - 1]?.end);
    expect((D - t.holdStart) / D).toBeCloseTo(HOLD_FRACTION, 1);
    for (const r of t.rings) expect(r.end).toBeGreaterThan(r.start);
  });

  it('without rings has only an intro and a long orbit', () => {
    const t = getLocationTimeline(D, 0);
    expect(t.rings).toEqual([]);
    expect(t.holdStart).toBe(t.introEnd);
    expect(t.introEnd).toBeLessThan(D / 2);
  });

  it('stays valid for tiny durations', () => {
    for (const total of [1, 2, 5, 12]) {
      const t = getLocationTimeline(total, 3);
      expect(t.introEnd).toBeLessThanOrEqual(total - 1);
      expect(t.holdStart).toBeLessThanOrEqual(total - 1);
      expect(t.holdStart).toBeGreaterThanOrEqual(t.introEnd);
    }
  });
});

describe('radii helpers', () => {
  it('sorts ascending without mutating the input and drops non-positive values', () => {
    const input = [5, 1, 3];
    const frozen = Object.freeze([...input]);
    expect(getSortedRadiiKm({ showRadiusKm: frozen as number[] })).toEqual([1, 3, 5]);
    expect(getSortedRadiiKm({ showRadiusKm: input })).toEqual([1, 3, 5]);
    expect(input).toEqual([5, 1, 3]);
    expect(getSortedRadiiKm({})).toEqual([]);
    expect(getSortedRadiiKm({ showRadiusKm: [0, 2] })).toEqual([2]);
    expect(getSortedRadiiKm({ showRadiusKm: [3, 1, 3] })).toEqual([1, 3]);
  });

  it('grows each ring from 0 to its radius with ease-out, then keeps it', () => {
    const t = getLocationTimeline(D, 3);
    const seg = t.rings[1]!;
    expect(getRingRadiusKm(t, 1, 3, seg.start - 5)).toBe(0);
    expect(getRingRadiusKm(t, 1, 3, seg.start)).toBe(0);
    expect(getRingRadiusKm(t, 1, 3, seg.end)).toBeCloseTo(3, 10);
    expect(getRingRadiusKm(t, 1, 3, D - 1)).toBeCloseTo(3, 10);
    const mid = getRingRadiusKm(t, 1, 3, (seg.start + seg.end) / 2);
    expect(mid).toBeGreaterThan(1.5); // ease-out: more than linear at the halfway point
    let prev = -1;
    for (let f = seg.start; f <= seg.end; f++) {
      const r = getRingRadiusKm(t, 1, 3, f);
      expect(r).toBeGreaterThanOrEqual(prev);
      prev = r;
    }
    expect(getRingProgress(t, 7, 10)).toBe(0);
  });

  it('fades the label in as the ring completes', () => {
    const t = getLocationTimeline(D, 3);
    const seg = t.rings[0]!;
    expect(getRingLabelOpacity(t, 0, seg.start)).toBe(0);
    expect(getRingLabelOpacity(t, 0, seg.end)).toBe(1);
    expect(getRingLabelOpacity(t, 0, D - 1)).toBe(1);
    const half = getRingLabelOpacity(t, 0, Math.round(seg.start + (seg.end - seg.start) * 0.75));
    expect(half).toBeGreaterThan(0);
    expect(half).toBeLessThan(1);
  });

  it('getRingStates returns ascending rings with final radius = target', () => {
    const states = getRingStates(scene([5, 1, 3]), D - 1, D);
    expect(states.map((s) => s.targetKm)).toEqual([1, 3, 5]);
    for (const s of states) {
      expect(s.radiusKm).toBeCloseTo(s.targetKm, 10);
      expect(s.labelOpacity).toBe(1);
    }
    expect(getRingStates(scene(), 100, D)).toEqual([]);
    expect(getIntroProgress(getLocationTimeline(D, 3), 0)).toBe(0);
  });
});

describe('formatRadiusLabel', () => {
  it('uses integers when whole and a decimal comma otherwise', () => {
    expect(formatRadiusLabel(1)).toBe('1 km');
    expect(formatRadiusLabel(5)).toBe('5 km');
    expect(formatRadiusLabel(1.5)).toBe('1,5 km');
    expect(formatRadiusLabel(0.25)).toBe('0,25 km');
    expect(formatRadiusLabel(2.0001)).toBe('2 km');
  });

  it('puts labels at the bottom-right of the screen', () => {
    expect(getLabelBearing(0)).toBe(140);
    expect(getLabelBearing(20)).toBe(160);
  });
});

describe('getLocationCamera', () => {
  it('is deterministic for the same input', () => {
    for (const f of [0, 1, 50, 123, 269]) {
      const a = getLocationCamera(scene([1, 3, 5]), f, D, 1920, 1080);
      const b = getLocationCamera(scene([1, 3, 5]), f, D, 1920, 1080);
      expect(a).toEqual(b);
    }
  });

  it('does not mutate the scene (unsorted radii are left alone)', () => {
    const s = scene([5, 1, 3]);
    getLocationCamera(s, 200, D, 1920, 1080);
    expect(s.showRadiusKm).toEqual([5, 1, 3]);
  });

  it('gives the same camera for unsorted and sorted radii', () => {
    for (const f of [0, 90, 150, 269]) {
      expect(getLocationCamera(scene([5, 1, 3]), f, D, 1920, 1080)).toEqual(
        getLocationCamera(scene([1, 3, 5]), f, D, 1920, 1080),
      );
    }
  });

  it('starts slightly zoomed in and tilted, centered on the project', () => {
    const c = getLocationCamera(scene([1, 3, 5]), 0, D, 1920, 1080);
    expect(c.zoom).toBeCloseTo(15.5 + INTRO_ZOOM_OFFSET, 6);
    expect(c.pitch).toBeCloseTo(PITCH_START, 6);
    expect(c.pitch).toBeGreaterThanOrEqual(40);
    expect(c.pitch).toBeLessThanOrEqual(50);
    expect(c.center).toEqual(CENTER);
    const end = getLocationCamera(scene([1, 3, 5]), D - 1, D, 1920, 1080);
    expect(end.pitch).toBeCloseTo(PITCH_END, 6);
    expect(end.center).toEqual(CENTER);
  });

  for (const { name, w, h } of SIZES) {
    describe(name, () => {
      const s = scene([1, 3, 5]);
      const cams = Array.from({ length: D }, (_, f) => getLocationCamera(s, f, D, w, h));

      it('never zooms in beyond scene.zoom + intro offset and never above scene.zoom after the intro', () => {
        const t = getLocationTimeline(D, 3);
        cams.forEach((c, f) => {
          expect(c.zoom).toBeLessThanOrEqual(15.5 + INTRO_ZOOM_OFFSET + 1e-9);
          if (f >= t.introEnd) expect(c.zoom).toBeLessThanOrEqual(15.5 + 1e-9);
        });
      });

      it('is continuous: tiny zoom, bearing and pitch steps between consecutive frames', () => {
        for (let f = 1; f < D; f++) {
          expect(Math.abs(cams[f]!.zoom - cams[f - 1]!.zoom)).toBeLessThan(0.1);
          expect(Math.abs(cams[f]!.bearing - cams[f - 1]!.bearing)).toBeLessThan(0.5);
          expect(Math.abs(cams[f]!.pitch - cams[f - 1]!.pitch)).toBeLessThan(0.5);
        }
      });

      it('zooms out monotonically from the intro end onwards', () => {
        const t = getLocationTimeline(D, 3);
        for (let f = t.introEnd + 1; f < D; f++) {
          expect(cams[f]!.zoom).toBeLessThanOrEqual(cams[f - 1]!.zoom + 1e-9);
        }
        // and it really zooms out
        expect(cams[D - 1]!.zoom).toBeLessThan(cams[t.introEnd]!.zoom - 1);
      });

      it('rotates the bearing slowly and continuously over the whole scene', () => {
        for (let f = 1; f < D; f++) expect(cams[f]!.bearing).toBeGreaterThan(cams[f - 1]!.bearing);
        const total = cams[D - 1]!.bearing - cams[0]!.bearing;
        expect(total).toBeGreaterThanOrEqual(20);
        expect(total).toBeLessThanOrEqual(30);
      });

      it('the final frame fits the largest ring (5 km) inside the viewport', () => {
        const last = cams[D - 1]!;
        const fit = fitBounds(bbox(circlePolygon(CENTER, 5, 64)), { width: w, height: h }, 0);
        // at the final zoom the 5 km bbox spans no more than the viewport
        expect(last.zoom).toBeLessThanOrEqual(fit.zoom);
        // and it is far below scene.zoom: 5 km does NOT fit at 15.5
        expect(last.zoom).toBeLessThan(15.5 - 2);
        // not absurdly zoomed out either (ring fills a reasonable part of the frame)
        expect(last.zoom).toBeGreaterThan(fit.zoom - 1.2);
      });

      it('the growing ring fits at every frame (camera zoom <= ring fit zoom)', () => {
        const t = getLocationTimeline(D, 3);
        for (let f = 0; f < D; f++) {
          const radii = [1, 3, 5];
          for (let i = 0; i < 3; i++) {
            const r = getRingRadiusKm(t, i, radii[i]!, f);
            if (r < 0.05) continue;
            const fit = getRingFitZoom(CENTER, r, w, h, cams[f]!.pitch);
            expect(cams[f]!.zoom).toBeLessThanOrEqual(fit + 1e-9);
          }
        }
      });
    });
  }

  it('holds the final zoom (ring-free hold phase) while the bearing keeps drifting', () => {
    const t = getLocationTimeline(D, 3);
    const a = getLocationCamera(scene([1, 3, 5]), t.holdStart, D, 1920, 1080);
    const b = getLocationCamera(scene([1, 3, 5]), D - 1, D, 1920, 1080);
    expect(b.zoom).toBeCloseTo(a.zoom, 9);
    expect(b.bearing).toBeGreaterThan(a.bearing);
  });

  it('without radii only eases in to scene.zoom and orbits', () => {
    const cams = Array.from({ length: D }, (_, f) => getLocationCamera(scene(), f, D, 1920, 1080));
    expect(cams[0]!.zoom).toBeCloseTo(15.5 + INTRO_ZOOM_OFFSET, 6);
    expect(cams[D - 1]!.zoom).toBeCloseTo(15.5, 9);
    for (let f = 1; f < D; f++) {
      expect(cams[f]!.zoom).toBeLessThanOrEqual(cams[f - 1]!.zoom + 1e-9);
      expect(cams[f]!.bearing).toBeGreaterThan(cams[f - 1]!.bearing);
    }
    const empty = getLocationCamera({ ...scene(), showRadiusKm: [] }, 100, D, 1920, 1080);
    expect(empty).toEqual(getLocationCamera(scene(), 100, D, 1920, 1080));
  });

  it('a ring that already fits at scene.zoom does not zoom out', () => {
    const c = getLocationCamera(
      { center: CENTER, zoom: 10, showRadiusKm: [0.5] },
      D - 1,
      D,
      1920,
      1080,
    );
    expect(c.zoom).toBeCloseTo(10, 6);
  });

  it('works for very short scenes', () => {
    const c = getLocationCamera(scene([1, 3, 5]), 0, 1, 1920, 1080);
    expect(Number.isFinite(c.zoom)).toBe(true);
    expect(Number.isFinite(c.bearing)).toBe(true);
  });
});
