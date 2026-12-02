import { describe, expect, it } from 'vitest';
import { stillScale } from '../src/still.js';

describe('stillScale', () => {
  it('downscales wide compositions to the max width', () => {
    expect(stillScale(1920, 1280)).toBeCloseTo(2 / 3, 5);
    expect(stillScale(3840, 1280)).toBeCloseTo(1 / 3, 5);
  });
  it('never upscales', () => {
    expect(stillScale(1080, 1280)).toBe(1);
    expect(stillScale(1280, 1280)).toBe(1);
  });
  it('ignores nonsense', () => {
    expect(stillScale(0, 1280)).toBe(1);
    expect(stillScale(1920, 0)).toBe(1);
  });
});
