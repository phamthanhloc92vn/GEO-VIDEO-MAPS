import { describe, expect, it } from 'vitest';
import { exampleSpec } from '@geovideo/scene-spec';
import type { VideoSpec } from '@geovideo/scene-spec';
import { getCardStartFrames, getGridColumns, getGridRows } from '../src/amenities-layout.js';
import { getCtaTiming, getPulse, getPulseRing } from '../src/cta-timing.js';
import { getFloorplanScale, getFloorplanTiming, getWipeProgress } from '../src/floorplan-timing.js';
import {
  KEN_BURNS_MIN_SCALE,
  KEN_BURNS_PAN,
  getActiveSlotIndex,
  getCaptionState,
  getKenBurnsSlots,
  getKenBurnsTransform,
  getSlotOpacity,
  isSlotVisible,
} from '../src/kenburns.js';
import { getOrientation, getUnit, rangeProgress } from '../src/layout.js';
import { createQrMatrix, displayUrl, qrToPathD } from '../src/qr.js';
import {
  formatMilestoneDate,
  getDoneFraction,
  getLineProgress,
  getMilestoneFractions,
  getNextMilestoneIndex,
  getNodeRevealFrame,
  sortMilestones,
} from '../src/timeline-layout.js';
import { getWatermarkOpacity } from '../src/watermark.js';
import { getSceneFrames } from '../src/metadata.js';

describe('layout helpers', () => {
  it('classifies orientation and unit', () => {
    expect(getOrientation(1920, 1080)).toBe('landscape');
    expect(getOrientation(1080, 1920)).toBe('portrait');
    expect(getOrientation(1080, 1080)).toBe('square');
    expect(getUnit(1920, 1080)).toBe(1);
    expect(getUnit(1080, 1920)).toBe(1);
    expect(getUnit(720, 1280)).toBeCloseTo(720 / 1080, 6);
  });

  it('rangeProgress clamps and handles empty ranges', () => {
    expect(rangeProgress(5, 10, 20)).toBe(0);
    expect(rangeProgress(15, 10, 20)).toBe(0.5);
    expect(rangeProgress(25, 10, 20)).toBe(1);
    expect(rangeProgress(9, 10, 10)).toBe(0);
    expect(rangeProgress(10, 10, 10)).toBe(1);
  });
});

describe('amenities grid layout', () => {
  it('picks 2-4 columns by aspect and count', () => {
    expect(getGridColumns(6, 'landscape')).toBe(3);
    expect(getGridColumns(4, 'landscape')).toBe(4);
    expect(getGridColumns(3, 'landscape')).toBe(3);
    expect(getGridColumns(8, 'landscape')).toBe(4);
    expect(getGridColumns(6, 'portrait')).toBe(2);
    expect(getGridColumns(12, 'portrait')).toBe(3);
    expect(getGridColumns(6, 'square')).toBe(3);
    expect(getGridColumns(4, 'square')).toBe(2);
    expect(getGridColumns(1, 'portrait')).toBe(1);
    for (const o of ['landscape', 'portrait', 'square'] as const) {
      for (let n = 1; n <= 20; n++) {
        const c = getGridColumns(n, o);
        expect(c).toBeGreaterThanOrEqual(1);
        expect(c).toBeLessThanOrEqual(4);
      }
    }
    expect(getGridRows(6, 3)).toBe(2);
    expect(getGridRows(7, 3)).toBe(3);
  });

  it('staggers cards in order and finishes entering by 55 % of the scene', () => {
    const starts = getCardStartFrames(6, 210, 30);
    expect(starts).toHaveLength(6);
    expect(starts[0]).toBe(15);
    for (let i = 1; i < starts.length; i++) expect(starts[i]!).toBeGreaterThan(starts[i - 1]!);
    const crowded = getCardStartFrames(30, 150, 30);
    expect(crowded.at(-1)!).toBeLessThanOrEqual(0.55 * 150 + 1);
    expect(getCardStartFrames(0, 100, 30)).toEqual([]);
  });
});

describe('ken burns', () => {
  it('slots tile the scene exactly and overlap by the cross-fade', () => {
    const slots = getKenBurnsSlots(2, 240, 27);
    expect(slots).toHaveLength(2);
    expect(slots[0]!.startFrame).toBe(0);
    expect(slots[1]!.fadeInFrames).toBe(27);
    expect(slots.at(-1)!.endFrame).toBe(240);
    expect(slots[0]!.endFrame - slots[1]!.startFrame).toBe(27);
    const one = getKenBurnsSlots(1, 100, 27);
    expect(one).toEqual([{ index: 0, startFrame: 0, endFrame: 100, fadeInFrames: 0 }]);
  });

  it('cross-fade is clamped for crowded scenes and slots stay ordered', () => {
    const slots = getKenBurnsSlots(8, 120, 60);
    for (let i = 1; i < slots.length; i++) {
      expect(slots[i]!.startFrame).toBeGreaterThan(slots[i - 1]!.startFrame);
      expect(slots[i]!.fadeInFrames).toBeLessThanOrEqual(Math.floor(120 / 16));
    }
  });

  it('opacity: first image opaque at once, later ones fade in; covered images unmount', () => {
    const slots = getKenBurnsSlots(2, 240, 30);
    expect(getSlotOpacity(slots[0]!, 0)).toBe(1);
    expect(getSlotOpacity(slots[1]!, slots[1]!.startFrame - 1)).toBe(0);
    expect(getSlotOpacity(slots[1]!, slots[1]!.startFrame + 15)).toBeCloseTo(0.5, 6);
    expect(getSlotOpacity(slots[1]!, slots[1]!.startFrame + 30)).toBe(1);
    expect(isSlotVisible(slots, 0, 10)).toBe(true);
    expect(isSlotVisible(slots, 0, slots[1]!.startFrame + 29)).toBe(true);
    expect(isSlotVisible(slots, 0, slots[1]!.startFrame + 30)).toBe(false);
    expect(isSlotVisible(slots, 1, slots[1]!.startFrame - 1)).toBe(false);
    expect(isSlotVisible(slots, 1, 239)).toBe(true);
    expect(getActiveSlotIndex(slots, 0)).toBe(0);
    expect(getActiveSlotIndex(slots, 239)).toBe(1);
  });

  it('alternates direction deterministically and never reveals the edges', () => {
    const a0 = getKenBurnsTransform(0, 0);
    const a1 = getKenBurnsTransform(0, 1);
    expect(a1.scale).toBeGreaterThan(a0.scale);
    expect(a1.translateX).toBeGreaterThan(a0.translateX);
    const b0 = getKenBurnsTransform(1, 0);
    const b1 = getKenBurnsTransform(1, 1);
    expect(b1.scale).toBeLessThan(b0.scale);
    expect(b1.translateY).toBeLessThan(b0.translateY);
    expect(getKenBurnsTransform(2, 1).translateX).toBeLessThan(0);
    expect(getKenBurnsTransform(4, 0.3)).toEqual(getKenBurnsTransform(0, 0.3));
    expect(getKenBurnsTransform(0, 0.3)).toEqual(getKenBurnsTransform(0, 0.3));
    for (let i = 0; i < 4; i++) {
      for (let p = 0; p <= 1; p += 0.1) {
        const t = getKenBurnsTransform(i, p);
        const room = ((t.scale - 1) / 2) * 100;
        expect(Math.abs(t.translateX)).toBeLessThanOrEqual(room);
        expect(Math.abs(t.translateY)).toBeLessThanOrEqual(room);
      }
    }
    expect(KEN_BURNS_PAN).toBeLessThan(((KEN_BURNS_MIN_SCALE - 1) / 2) * 100);
  });

  it('caption slides in after the cross-fade, leaves before the next image, last one stays', () => {
    const fps = 30;
    const slots = getKenBurnsSlots(2, 240, 27);
    expect(getCaptionState(slots, 0, 0, fps).opacity).toBe(0);
    expect(getCaptionState(slots, 0, 60, fps).opacity).toBe(1);
    expect(getCaptionState(slots, 0, 60, fps).slide).toBe(0);
    const next = slots[1]!.startFrame;
    expect(getCaptionState(slots, 0, next, fps).opacity).toBe(0);
    expect(getCaptionState(slots, 1, next + 5, fps).opacity).toBe(0);
    expect(getCaptionState(slots, 1, 239, fps).opacity).toBe(1);
    expect(getCaptionState(slots, 5, 10, fps).opacity).toBe(0);
  });
});

describe('floorplan timing', () => {
  it('wipe progresses from 0 to 1 and the badge lands as the wipe ends', () => {
    const t = getFloorplanTiming(180, 30);
    expect(t.wipeStart).toBe(15);
    expect(t.wipeEnd - t.wipeStart).toBe(72);
    expect(t.badgeStart).toBeLessThan(t.wipeEnd);
    expect(getWipeProgress(0, t)).toBe(0);
    expect(getWipeProgress(t.wipeEnd, t)).toBe(1);
    expect(getWipeProgress(179, t)).toBe(1);
    expect(getFloorplanScale(0, t)).toBeCloseTo(0.94, 6);
    expect(getFloorplanScale(t.wipeEnd, t)).toBeCloseTo(1, 6);
    const short = getFloorplanTiming(60, 30);
    expect(short.wipeEnd - short.wipeStart).toBe(27);
  });
});

describe('progress timeline', () => {
  it('formats dates as T<month>/<year>', () => {
    expect(formatMilestoneDate('2025-03-01')).toBe('T3/2025');
    expect(formatMilestoneDate('2026-06-30')).toBe('T6/2026');
    expect(formatMilestoneDate('2027-12-31')).toBe('T12/2027');
    expect(formatMilestoneDate('garbage')).toBe('garbage');
    expect(formatMilestoneDate('2025-13-01')).toBe('2025-13-01');
  });

  it('sorts chronologically (stable) without mutating', () => {
    const input = [
      { date: '2027-01-01', done: false, label: 'c' },
      { date: '2025-01-01', done: true, label: 'a' },
      { date: '2025-01-01', done: true, label: 'b' },
    ];
    const sorted = sortMilestones(input);
    expect(sorted.map((m) => m.label)).toEqual(['a', 'b', 'c']);
    expect(input[0]!.label).toBe('c');
  });

  it('places nodes at slot centers and times the line so nodes pop when it arrives', () => {
    expect(getMilestoneFractions(3)).toEqual([1 / 6, 0.5, 5 / 6]);
    expect(getMilestoneFractions(0)).toEqual([]);
    const d = 180;
    const fps = 30;
    expect(getLineProgress(0, d, fps)).toBe(0);
    expect(getLineProgress(d, d, fps)).toBe(1);
    const first = getNodeRevealFrame(0, 3, d, fps);
    const mid = getNodeRevealFrame(1, 3, d, fps);
    const end = getNodeRevealFrame(2, 3, d, fps);
    expect(first).toBe(15);
    expect(mid).toBeGreaterThan(first);
    expect(end).toBe(d - 60);
    expect(getLineProgress(mid, d, fps)).toBeCloseTo(0.5, 1);
    expect(getNodeRevealFrame(0, 1, d, fps)).toBe(15);
  });

  it('done fraction covers the leading run of completed milestones', () => {
    const m = (...flags: boolean[]) => flags.map((done) => ({ date: '2025-01-01', done }));
    expect(getDoneFraction(m(true, true, false))).toBe(0.5);
    expect(getDoneFraction(m(true, true, true))).toBe(1);
    expect(getDoneFraction(m(true, false, false))).toBe(0);
    expect(getDoneFraction(m(false, false))).toBe(0);
    expect(getDoneFraction(m(true))).toBe(0);
    expect(getNextMilestoneIndex(m(true, true, false))).toBe(2);
    expect(getNextMilestoneIndex(m(true, true))).toBe(-1);
  });
});

describe('call to action', () => {
  it('blocks enter in order and the pulse is a smooth periodic wave', () => {
    const t = getCtaTiming(30);
    expect(t.headline).toBeLessThan(t.price);
    expect(t.price).toBeLessThan(t.hotline);
    expect(t.hotline).toBeLessThan(t.qr);
    expect(t.qr).toBeLessThan(t.address);
    expect(t.address).toBeLessThan(t.pulseStart);
    expect(getPulse(t.pulseStart - 1, t.pulseStart, 30)).toBe(0);
    expect(getPulse(t.pulseStart, t.pulseStart, 30)).toBeCloseTo(0, 6);
    expect(getPulse(t.pulseStart + 22.5, t.pulseStart, 30)).toBeCloseTo(1, 6);
    expect(getPulse(t.pulseStart + 45, t.pulseStart, 30)).toBeCloseTo(0, 6);
    expect(getPulseRing(t.pulseStart + 45, t.pulseStart, 30)).toBeCloseTo(0, 6);
    expect(getPulseRing(t.pulseStart + 22.5, t.pulseStart, 30)).toBeCloseTo(0.5, 6);
  });
});

describe('qr code', () => {
  it('builds a square matrix with finder patterns and a path for the dark modules', () => {
    const m = createQrMatrix('https://example.com/sakura-riverside');
    expect(m.length).toBeGreaterThanOrEqual(21);
    expect(m.every((row) => row.length === m.length)).toBe(true);
    // finder pattern: 7x7 dark ring in three corners
    const n = m.length;
    for (const [r0, c0] of [
      [0, 0],
      [0, n - 7],
      [n - 7, 0],
    ] as const) {
      expect(m[r0]![c0]).toBe(true);
      expect(m[r0 + 3]![c0 + 3]).toBe(true);
      expect(m[r0 + 1]![c0 + 1]).toBe(false);
      expect(m[r0 + 6]![c0 + 6]).toBe(true);
    }
    const d = qrToPathD(m);
    expect(d.startsWith('M0 0h7')).toBe(true);
    // total path area == number of dark modules
    const dark = m.flat().filter(Boolean).length;
    let area = 0;
    for (const match of d.matchAll(/h(\d+)v1h-\d+z/g)) area += Number(match[1]);
    expect(area).toBe(dark);
  });

  it('is deterministic and handles non-ASCII text', () => {
    expect(createQrMatrix('https://a.vn/x')).toEqual(createQrMatrix('https://a.vn/x'));
    expect(createQrMatrix('https://a.vn/căn-hộ').length).toBeGreaterThanOrEqual(21);
    expect(qrToPathD([[false, false]])).toBe('');
  });

  it('shortens the URL for the caption', () => {
    expect(displayUrl('https://example.com/a/b?x=1#y')).toBe('example.com/a/b');
    expect(displayUrl('http://example.com/')).toBe('example.com');
  });
});

describe('logo watermark opacity', () => {
  const frames = getSceneFrames(exampleSpec);
  const location = frames[1]!;
  const cta = frames.at(-1)!;

  it('is hidden during the globe intro, fades in after it and out at the CTA', () => {
    expect(getWatermarkOpacity(exampleSpec, 0)).toBe(0);
    expect(getWatermarkOpacity(exampleSpec, location.startFrame - 1)).toBe(0);
    expect(getWatermarkOpacity(exampleSpec, location.startFrame + 9)).toBeCloseTo(0.5, 6);
    expect(getWatermarkOpacity(exampleSpec, location.startFrame + 18)).toBe(1);
    expect(getWatermarkOpacity(exampleSpec, cta.startFrame - 1)).toBe(1);
    expect(
      getWatermarkOpacity(exampleSpec, cta.startFrame + cta.transitionIn!.durationInFrames),
    ).toBe(0);
    expect(getWatermarkOpacity(exampleSpec, cta.endFrame - 1)).toBe(0);
  });

  it('shows from frame 0 when the video does not open with the globe', () => {
    const spec: VideoSpec = { ...exampleSpec, scenes: exampleSpec.scenes.slice(1, 3) };
    expect(getWatermarkOpacity(spec, 0)).toBe(1);
  });

  it('a hard-cut CTA fades the logo out over 0.4 s', () => {
    const lastScene = exampleSpec.scenes.at(-1)!;
    const spec: VideoSpec = {
      ...exampleSpec,
      scenes: [
        ...exampleSpec.scenes.slice(1, 2),
        { ...lastScene, transition: { type: 'none', durationSec: 0 } },
      ],
    };
    const f = getSceneFrames(spec);
    expect(getWatermarkOpacity(spec, f[1]!.startFrame)).toBe(1);
    expect(getWatermarkOpacity(spec, f[1]!.startFrame + 12)).toBe(0);
  });
});
