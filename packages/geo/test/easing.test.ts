import { describe, expect, it } from 'vitest';
import { applyEasing, easeIn, easeInOut, easeOut, linear } from '../src/index.js';

const fns = { linear, easeIn, easeOut, easeInOut };

describe('easing', () => {
  for (const [name, fn] of Object.entries(fns)) {
    it(`${name}: endpoints and monotonicity`, () => {
      expect(fn(0)).toBe(0);
      expect(fn(1)).toBe(1);
      let prev = -Infinity;
      for (let i = 0; i <= 100; i++) {
        const v = fn(i / 100);
        expect(v).toBeGreaterThanOrEqual(prev);
        prev = v;
      }
    });

    it(`${name}: clamps t`, () => {
      expect(fn(-5)).toBe(0);
      expect(fn(7)).toBe(1);
    });
  }

  it('has the expected shapes', () => {
    expect(easeIn(0.5)).toBeLessThan(0.5);
    expect(easeOut(0.5)).toBeGreaterThan(0.5);
    expect(easeInOut(0.5)).toBeCloseTo(0.5, 12);
    expect(easeInOut(0.25)).toBeLessThan(0.25);
    expect(easeInOut(0.75)).toBeGreaterThan(0.75);
    expect(linear(0.3)).toBe(0.3);
  });

  it('applyEasing dispatches by name (flyTo maps to easeInOut)', () => {
    expect(applyEasing('linear', 0.3)).toBe(linear(0.3));
    expect(applyEasing('easeIn', 0.3)).toBe(easeIn(0.3));
    expect(applyEasing('easeOut', 0.3)).toBe(easeOut(0.3));
    expect(applyEasing('easeInOut', 0.3)).toBe(easeInOut(0.3));
    expect(applyEasing('flyTo', 0.3)).toBe(easeInOut(0.3));
    expect(applyEasing('easeIn', 2)).toBe(1);
  });
});
