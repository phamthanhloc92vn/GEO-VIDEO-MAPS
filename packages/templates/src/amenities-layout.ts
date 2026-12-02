import type { Orientation } from './layout.js';

/**
 * Columns of the amenity grid (2-4 normally; fewer for a lone item).
 * landscape: n for n <= 4, 3 for 5-6, 4 for 7-8, 3 for 9, 4 beyond; portrait: 2 (3 above 9 items);
 * square: 2 for 3-4, 3 for 5-9, 4 beyond.
 */
export function getGridColumns(count: number, orientation: Orientation): number {
  const n = Math.max(1, Math.floor(count));
  switch (orientation) {
    case 'landscape':
      if (n <= 4) return n;
      if (n <= 6) return 3;
      if (n <= 8) return 4;
      return n === 9 ? 3 : 4;
    case 'portrait':
      if (n === 1) return 1;
      return n > 9 ? 3 : 2;
    case 'square':
      if (n <= 2) return n;
      if (n <= 4) return 2;
      return n <= 9 ? 3 : 4;
  }
}

export function getGridRows(count: number, columns: number): number {
  return Math.max(1, Math.ceil(Math.max(1, count) / Math.max(1, columns)));
}

/**
 * Frame at which each card starts to enter: after the title (0.5 s), spaced 0.12 s apart, but
 * squeezed so the last card starts no later than 55 % into the scene (cards hold afterwards).
 */
export function getCardStartFrames(count: number, durationInFrames: number, fps: number): number[] {
  const base = Math.round(0.5 * fps);
  const preferredStep = 0.12 * fps;
  const room = Math.max(0, 0.55 * durationInFrames - base);
  const step = count > 1 ? Math.min(preferredStep, room / (count - 1)) : 0;
  return Array.from({ length: Math.max(0, count) }, (_, i) => base + Math.round(i * step));
}
