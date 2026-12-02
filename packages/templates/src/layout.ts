export type Orientation = 'landscape' | 'portrait' | 'square';

/** landscape: ratio > 1.2, portrait: ratio < 1/1.2, otherwise square-ish. */
export function getOrientation(width: number, height: number): Orientation {
  const ratio = width / height;
  if (ratio > 1.2) return 'landscape';
  if (ratio < 1 / 1.2) return 'portrait';
  return 'square';
}

/** Design unit: 1 at 1080 px on the short edge (every size in scenes is `n * unit`). */
export function getUnit(width: number, height: number): number {
  return Math.min(width, height) / 1080;
}

export function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

/** Progress 0..1 of `frame` inside [start, end] (clamped; end <= start gives a step at start). */
export function rangeProgress(frame: number, start: number, end: number): number {
  if (end <= start) return frame >= start ? 1 : 0;
  return clamp01((frame - start) / (end - start));
}
