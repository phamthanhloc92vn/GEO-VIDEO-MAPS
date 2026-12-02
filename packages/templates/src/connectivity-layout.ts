/**
 * Pure 2D layout of the destination info chips (screen space, px). Each chip hangs off its
 * marker; this picks the side that keeps it inside the frame and away from markers, the origin
 * pin and chips that were placed before it. No React / DOM, so it can be unit-tested.
 */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type ChipSide = 'right' | 'left' | 'above' | 'below';

export interface ChipRequest {
  /** Marker center on screen. */
  anchor: { x: number; y: number };
  /** Chip size (px). */
  size: { w: number; h: number };
  /** Side tried first (e.g. pointing away from the origin). */
  preferred: ChipSide;
}

export interface PlacedChip {
  box: Box;
  side: ChipSide;
  /** Overlap + overflow area that could not be avoided (0 = clean placement). */
  penalty: number;
}

export function overlapArea(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** Shifts `box` (without resizing) so it lies inside `bounds` where possible. */
export function clampBox(box: Box, bounds: Box): Box {
  const maxX = bounds.x + bounds.w - box.w;
  const maxY = bounds.y + bounds.h - box.h;
  return {
    ...box,
    x: Math.max(bounds.x, Math.min(box.x, Math.max(bounds.x, maxX))),
    y: Math.max(bounds.y, Math.min(box.y, Math.max(bounds.y, maxY))),
  };
}

/** The chip box next to a marker on one side; `gap` is the clearance from the marker center. */
export function sideBox(
  anchor: { x: number; y: number },
  size: { w: number; h: number },
  side: ChipSide,
  gap: number,
): Box {
  switch (side) {
    case 'right':
      return { x: anchor.x + gap, y: anchor.y - size.h / 2, ...size };
    case 'left':
      return { x: anchor.x - gap - size.w, y: anchor.y - size.h / 2, ...size };
    case 'above':
      return { x: anchor.x - size.w / 2, y: anchor.y - gap - size.h, ...size };
    case 'below':
      return { x: anchor.x - size.w / 2, y: anchor.y + gap, ...size };
  }
}

const OPPOSITE: Record<ChipSide, ChipSide> = {
  right: 'left',
  left: 'right',
  above: 'below',
  below: 'above',
};

/** Candidate order for a preferred side: itself, opposite, then the two vertical/horizontal ones. */
export function sideOrder(preferred: ChipSide): ChipSide[] {
  const perpendicular: ChipSide[] =
    preferred === 'left' || preferred === 'right' ? ['above', 'below'] : ['right', 'left'];
  return [preferred, OPPOSITE[preferred], ...perpendicular];
}

/**
 * Places the chips in order (earlier chips have priority and are never moved by later ones, so a
 * chip does not jump when another one appears). For each chip the candidate sides are tried in
 * `sideOrder`; a candidate is shifted into `bounds`, then scored by its overlap with `obstacles`
 * (markers, origin pin) and with the chips already placed. The first clean candidate wins; if none
 * is clean, the one with the smallest penalty does.
 */
export function layoutChips(
  chips: readonly ChipRequest[],
  obstacles: readonly Box[],
  bounds: Box,
  gap: number,
): PlacedChip[] {
  const placed: PlacedChip[] = [];
  for (const chip of chips) {
    let best: PlacedChip | null = null;
    for (const side of sideOrder(chip.preferred)) {
      const raw = sideBox(chip.anchor, chip.size, side, gap);
      const box = clampBox(raw, bounds);
      let penalty = 0;
      for (const o of obstacles) penalty += overlapArea(box, o);
      for (const p of placed) penalty += overlapArea(box, p.box);
      // Whatever the clamp could not fix (chip bigger than the bounds) still counts.
      penalty += Math.max(0, box.w - bounds.w) * box.h + Math.max(0, box.h - bounds.h) * box.w;
      // Mild cost for being pushed away from the marker, so unpushed sides win ties.
      penalty += (Math.abs(box.x - raw.x) + Math.abs(box.y - raw.y)) * 0.5;
      if (!best || penalty < best.penalty) best = { box, side, penalty };
      if (penalty === 0) break;
    }
    placed.push(best as PlacedChip);
  }
  return placed;
}
