import { describe, expect, it } from 'vitest';
import {
  clampBox,
  layoutChips,
  overlapArea,
  sideBox,
  sideOrder,
  type Box,
  type ChipRequest,
} from '../src/connectivity-layout.js';

const BOUNDS: Box = { x: 40, y: 40, w: 1840, h: 900 };
const SIZE = { w: 300, h: 80 };

describe('geometry helpers', () => {
  it('computes overlap areas', () => {
    expect(overlapArea({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 5, w: 10, h: 10 })).toBe(25);
    expect(overlapArea({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 10, h: 10 })).toBe(0);
    expect(overlapArea({ x: 0, y: 0, w: 10, h: 10 }, { x: 50, y: 50, w: 1, h: 1 })).toBe(0);
  });

  it('puts the chip box on the requested side of the marker', () => {
    const a = { x: 500, y: 400 };
    expect(sideBox(a, SIZE, 'right', 40)).toEqual({ x: 540, y: 360, ...SIZE });
    expect(sideBox(a, SIZE, 'left', 40)).toEqual({ x: 160, y: 360, ...SIZE });
    expect(sideBox(a, SIZE, 'above', 40)).toEqual({ x: 350, y: 280, ...SIZE });
    expect(sideBox(a, SIZE, 'below', 40)).toEqual({ x: 350, y: 440, ...SIZE });
  });

  it('clamps a box into the bounds without resizing it', () => {
    expect(clampBox({ x: -50, y: 10, ...SIZE }, BOUNDS)).toEqual({ x: 40, y: 40, ...SIZE });
    expect(clampBox({ x: 1800, y: 900, ...SIZE }, BOUNDS)).toEqual({
      x: 1880 - 300,
      y: 940 - 80,
      ...SIZE,
    });
    expect(clampBox({ x: 100, y: 100, ...SIZE }, BOUNDS)).toEqual({ x: 100, y: 100, ...SIZE });
  });

  it('tries the preferred side first, then the opposite, then the perpendicular ones', () => {
    expect(sideOrder('right')).toEqual(['right', 'left', 'above', 'below']);
    expect(sideOrder('above')).toEqual(['above', 'below', 'right', 'left']);
  });
});

describe('layoutChips', () => {
  const req = (x: number, y: number, preferred: ChipRequest['preferred']): ChipRequest => ({
    anchor: { x, y },
    size: SIZE,
    preferred,
  });

  it('uses the preferred side when it is free', () => {
    const [r] = layoutChips([req(900, 500, 'right')], [], BOUNDS, 40);
    expect(r?.side).toBe('right');
    expect(r?.penalty).toBe(0);
    expect(r?.box).toEqual(sideBox({ x: 900, y: 500 }, SIZE, 'right', 40));
  });

  it('flips to the other side when the preferred one would leave the frame', () => {
    const [r] = layoutChips([req(120, 500, 'left')], [], BOUNDS, 40);
    expect(r?.side).toBe('right');
    expect(r?.penalty).toBe(0);
  });

  it('avoids obstacles such as the marker of the origin pin', () => {
    const pin: Box = { x: 950, y: 400, w: 200, h: 200 };
    const [r] = layoutChips([req(900, 500, 'right')], [pin], BOUNDS, 40);
    expect(r?.side).not.toBe('right');
    expect(overlapArea(r!.box, pin)).toBe(0);
  });

  it('keeps earlier chips where they are and moves later ones away from them', () => {
    const first = layoutChips([req(900, 500, 'right')], [], BOUNDS, 40);
    const both = layoutChips([req(900, 500, 'right'), req(900, 520, 'right')], [], BOUNDS, 40);
    expect(both[0]).toEqual(first[0]);
    expect(overlapArea(both[0]!.box, both[1]!.box)).toBe(0);
    expect(both[1]!.side).not.toBe('right');
  });

  it('always returns boxes inside the bounds when the chip fits', () => {
    const anchors = [
      [60, 60],
      [1860, 60],
      [60, 920],
      [1860, 920],
      [960, 480],
    ] as const;
    for (const [x, y] of anchors) {
      for (const side of ['right', 'left', 'above', 'below'] as const) {
        const [r] = layoutChips([req(x, y, side)], [], BOUNDS, 40);
        expect(r!.box.x).toBeGreaterThanOrEqual(BOUNDS.x);
        expect(r!.box.y).toBeGreaterThanOrEqual(BOUNDS.y);
        expect(r!.box.x + r!.box.w).toBeLessThanOrEqual(BOUNDS.x + BOUNDS.w);
        expect(r!.box.y + r!.box.h).toBeLessThanOrEqual(BOUNDS.y + BOUNDS.h);
      }
    }
  });

  it('is deterministic and reports a penalty when nothing is clean', () => {
    const wall: Box = { x: 0, y: 0, w: 1920, h: 1080 };
    const a = layoutChips([req(900, 500, 'right')], [wall], BOUNDS, 40);
    const b = layoutChips([req(900, 500, 'right')], [wall], BOUNDS, 40);
    expect(a).toEqual(b);
    expect(a[0]!.penalty).toBeGreaterThan(0);
  });
});
