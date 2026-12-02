import { easeInOut, easeOut } from '@geovideo/geo';
import { rangeProgress } from './layout.js';

export interface FloorplanTiming {
  /** Paper/card fade-in. */
  cardStart: number;
  cardEnd: number;
  /** Title slides in. */
  titleStart: number;
  titleEnd: number;
  /** The floorplan wipe (left to right) with a slight scale-up. */
  wipeStart: number;
  wipeEnd: number;
  /** Area badge pops in (spring start). */
  badgeStart: number;
}

/**
 * Timing of the reveal in frames: card 0-0.4 s, title from 0.2 s, wipe from 0.5 s lasting
 * min(2.4 s, 45 % of the scene), badge 0.4 s before the wipe ends.
 */
export function getFloorplanTiming(durationInFrames: number, fps: number): FloorplanTiming {
  const wipeStart = Math.round(0.5 * fps);
  const wipeLength = Math.max(1, Math.round(Math.min(2.4 * fps, 0.45 * durationInFrames)));
  const wipeEnd = wipeStart + wipeLength;
  return {
    cardStart: 0,
    cardEnd: Math.round(0.4 * fps),
    titleStart: Math.round(0.2 * fps),
    titleEnd: Math.round(0.8 * fps),
    wipeStart,
    wipeEnd,
    badgeStart: Math.max(0, wipeEnd - Math.round(0.4 * fps)),
  };
}

/** Eased wipe progress 0..1. */
export function getWipeProgress(frame: number, timing: FloorplanTiming): number {
  return easeInOut(rangeProgress(frame, timing.wipeStart, timing.wipeEnd));
}

/** Scale of the floorplan: 0.94 -> 1 along the wipe. */
export function getFloorplanScale(frame: number, timing: FloorplanTiming): number {
  return 0.94 + 0.06 * easeOut(rangeProgress(frame, timing.wipeStart, timing.wipeEnd));
}
