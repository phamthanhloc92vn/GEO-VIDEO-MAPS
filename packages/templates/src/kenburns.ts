import { easeInOut } from '@geovideo/geo';
import { rangeProgress } from './layout.js';

export interface KenBurnsSlot {
  index: number;
  /** First frame the image is on screen (it fades in from here unless it is the first one). */
  startFrame: number;
  /** Exclusive end frame; the last slot ends exactly at the scene's end. */
  endFrame: number;
  /** Frames of cross-fade into this slot (0 for the first). */
  fadeInFrames: number;
}

/**
 * Splits the scene into `count` overlapping slots. Slot i starts at i * (L - X) where X is the
 * cross-fade and L the slot length, so the slots tile exactly [0, durationInFrames]
 * (L = (D + (n - 1) * X) / n). The cross-fade is clamped so every image gets a decent solo time.
 */
export function getKenBurnsSlots(
  count: number,
  durationInFrames: number,
  crossfadeFrames: number,
): KenBurnsSlot[] {
  const n = Math.max(1, Math.floor(count));
  const d = Math.max(1, durationInFrames);
  const x = n === 1 ? 0 : Math.max(0, Math.min(crossfadeFrames, Math.floor(d / (2 * n))));
  const length = (d + (n - 1) * x) / n;
  return Array.from({ length: n }, (_, i) => ({
    index: i,
    startFrame: Math.round(i * (length - x)),
    endFrame: i === n - 1 ? d : Math.round(i * (length - x) + length),
    fadeInFrames: i === 0 ? 0 : x,
  }));
}

/** Opacity of a slot's image: 0 before it starts, fades in over `fadeInFrames`, then 1. */
export function getSlotOpacity(slot: KenBurnsSlot, frame: number): number {
  if (frame < slot.startFrame) return 0;
  if (slot.fadeInFrames <= 0) return 1;
  return rangeProgress(frame, slot.startFrame, slot.startFrame + slot.fadeInFrames);
}

/** True while the slot's image has to be mounted (the next one fully covers it afterwards). */
export function isSlotVisible(slots: KenBurnsSlot[], index: number, frame: number): boolean {
  const slot = slots[index];
  if (!slot) return false;
  if (frame < slot.startFrame) return false;
  const next = slots[index + 1];
  const coveredFrom = next ? next.startFrame + next.fadeInFrames : slot.endFrame;
  return frame < coveredFrom;
}

export interface KenBurnsTransform {
  scale: number;
  /** Translation in percent of the element size. */
  translateX: number;
  translateY: number;
}

export const KEN_BURNS_MIN_SCALE = 1.08;
export const KEN_BURNS_MAX_SCALE = 1.2;
/** Max pan (percent): below (MIN_SCALE - 1) / 2 * 100 = 4 %, so the edges are never revealed. */
export const KEN_BURNS_PAN = 3;

/**
 * Slow zoom + pan, direction alternating by image index (cycle of 4):
 * 0 zoom in + pan left to right, 1 zoom out + pan upwards, 2 zoom in + pan right to left,
 * 3 zoom out + pan downwards. `progress` is the slot's local 0..1 time.
 */
export function getKenBurnsTransform(index: number, progress: number): KenBurnsTransform {
  const t = easeInOut(Math.min(1, Math.max(0, progress)));
  const lerp = (a: number, b: number) => a + (b - a) * t;
  switch (((index % 4) + 4) % 4) {
    case 0:
      return {
        scale: lerp(KEN_BURNS_MIN_SCALE, KEN_BURNS_MAX_SCALE),
        translateX: lerp(-KEN_BURNS_PAN, KEN_BURNS_PAN),
        translateY: 0,
      };
    case 1:
      return {
        scale: lerp(KEN_BURNS_MAX_SCALE, KEN_BURNS_MIN_SCALE),
        translateX: 0,
        translateY: lerp(KEN_BURNS_PAN, -KEN_BURNS_PAN),
      };
    case 2:
      return {
        scale: lerp(KEN_BURNS_MIN_SCALE, KEN_BURNS_MAX_SCALE),
        translateX: lerp(KEN_BURNS_PAN, -KEN_BURNS_PAN),
        translateY: 0,
      };
    default:
      return {
        scale: lerp(KEN_BURNS_MAX_SCALE, KEN_BURNS_MIN_SCALE),
        translateX: 0,
        translateY: lerp(-KEN_BURNS_PAN, KEN_BURNS_PAN),
      };
  }
}

/** Local 0..1 time of a slot (0 at its start, 1 at its end). */
export function getSlotProgress(slot: KenBurnsSlot, frame: number): number {
  return rangeProgress(frame, slot.startFrame, slot.endFrame);
}

export interface CaptionState {
  opacity: number;
  /** 1 = fully slid out (left), 0 = in place. */
  slide: number;
}

/**
 * Lower-third caption of one slot: slides/fades in 0.15 s after the image has finished its
 * cross-fade and fades out 0.4 s before the next image starts. The last caption stays until the
 * end of the scene.
 */
export function getCaptionState(
  slots: KenBurnsSlot[],
  index: number,
  frame: number,
  fps: number,
): CaptionState {
  const slot = slots[index];
  if (!slot) return { opacity: 0, slide: 1 };
  const enterStart = slot.startFrame + slot.fadeInFrames + Math.round(0.15 * fps);
  const enter = easeInOut(rangeProgress(frame, enterStart, enterStart + Math.round(0.5 * fps)));
  const next = slots[index + 1];
  const exit = next
    ? rangeProgress(frame, next.startFrame - Math.round(0.4 * fps), next.startFrame)
    : 0;
  return { opacity: enter * (1 - exit), slide: 1 - enter };
}

/** Index of the image currently "in charge" (changes halfway through each cross-fade). */
export function getActiveSlotIndex(slots: KenBurnsSlot[], frame: number): number {
  let active = 0;
  slots.forEach((slot, i) => {
    if (frame >= slot.startFrame + slot.fadeInFrames / 2) active = i;
  });
  return active;
}
