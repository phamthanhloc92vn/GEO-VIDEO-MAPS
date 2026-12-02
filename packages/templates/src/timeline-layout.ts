import { rangeProgress } from './layout.js';

export interface MilestoneLike {
  date: string;
  done: boolean;
}

/**
 * Milestone date as "T3/2025" (Vietnamese "Tháng 3/2025": month without leading zero, year).
 * Input is the schema's ISO date "yyyy-mm-dd"; the day is dropped because a build milestone is
 * quoted by month. Parsed from the string (no Date), so it is timezone-independent.
 * Anything that does not look like an ISO date is returned unchanged.
 */
export function formatMilestoneDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m || !m[1] || !m[2]) return iso;
  const month = Number(m[2]);
  if (month < 1 || month > 12) return iso;
  return `T${month}/${m[1]}`;
}

/** Stable sort by ISO date (chronological); the input is not mutated. */
export function sortMilestones<T extends MilestoneLike>(milestones: readonly T[]): T[] {
  return milestones
    .map((m, i) => ({ m, i }))
    .sort((a, b) => (a.m.date < b.m.date ? -1 : a.m.date > b.m.date ? 1 : a.i - b.i))
    .map((x) => x.m);
}

/** Center of each milestone slot along the main axis, as a fraction 0..1: (i + 0.5) / n. */
export function getMilestoneFractions(count: number): number[] {
  const n = Math.max(0, count);
  return Array.from({ length: n }, (_, i) => (i + 0.5) / n);
}

/**
 * Progress 0..1 of the line along the track (first node to last node), linear in time so a node
 * "pops" exactly when the line reaches it: draws from 0.5 s to (duration - 2 s).
 */
export function getLineProgress(frame: number, durationInFrames: number, fps: number): number {
  const start = Math.round(0.5 * fps);
  const end = Math.max(start + 1, durationInFrames - Math.round(2 * fps));
  return rangeProgress(frame, start, end);
}

/** Frame at which the line reaches node `index` of `count`. */
export function getNodeRevealFrame(
  index: number,
  count: number,
  durationInFrames: number,
  fps: number,
): number {
  const start = Math.round(0.5 * fps);
  const end = Math.max(start + 1, durationInFrames - Math.round(2 * fps));
  if (count <= 1) return start;
  return Math.round(start + (index / (count - 1)) * (end - start));
}

/**
 * Fraction of the track (0..1, first node to last node) covered by completed milestones: the
 * position of the last node of the leading run of `done` milestones. 0 when the first one is not
 * done (or there is a single node).
 */
export function getDoneFraction(milestones: readonly MilestoneLike[]): number {
  const n = milestones.length;
  if (n <= 1) return 0;
  let lastDone = -1;
  for (let i = 0; i < n; i++) {
    if (milestones[i]?.done) lastDone = i;
    else break;
  }
  return lastDone <= 0 ? 0 : lastDone / (n - 1);
}

/** Index of the first milestone that is not done (the "next" one), or -1 when all are done. */
export function getNextMilestoneIndex(milestones: readonly MilestoneLike[]): number {
  return milestones.findIndex((m) => !m.done);
}
