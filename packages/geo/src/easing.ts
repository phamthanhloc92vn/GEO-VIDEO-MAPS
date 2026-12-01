import type { Easing } from '@geovideo/scene-spec';

function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

export function linear(t: number): number {
  return clamp01(t);
}

/** Cubic ease-in. */
export function easeIn(t: number): number {
  const x = clamp01(t);
  return x * x * x;
}

/** Cubic ease-out. */
export function easeOut(t: number): number {
  const x = 1 - clamp01(t);
  return 1 - x * x * x;
}

/** Cubic ease-in-out. */
export function easeInOut(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/**
 * Apply a named easing; `t` is clamped to [0, 1]. `flyTo` is a camera-path mode, not a curve:
 * as a plain progress curve it maps to `easeInOut` (the progress curve camera-path uses for flyTo).
 */
export function applyEasing(name: Easing, t: number): number {
  switch (name) {
    case 'linear':
      return linear(t);
    case 'easeIn':
      return easeIn(t);
    case 'easeOut':
      return easeOut(t);
    case 'easeInOut':
    case 'flyTo':
      return easeInOut(t);
  }
}
