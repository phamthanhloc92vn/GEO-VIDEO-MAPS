import { describe, expect, it } from 'vitest';
import { defaultConcurrency } from '../src/concurrency.js';
import {
  bundlingProgress,
  doneProgress,
  formatProgressLine,
  normalizeRenderProgress,
} from '../src/progress.js';

describe('normalizeRenderProgress', () => {
  it('reports rendering until all frames are captured', () => {
    const p = normalizeRenderProgress({ renderedFrames: 60, encodedFrames: 30 }, 240, 10_000);
    expect(p.stage).toBe('rendering');
    expect(p.progress).toBeCloseTo(0.25);
    expect(p.totalFrames).toBe(240);
    // overall = 90/480 = 0.1875; remaining = 10s * 0.8125 / 0.1875
    expect(p.etaSec).toBe(43);
  });

  it('switches to encoding once rendering is complete', () => {
    const p = normalizeRenderProgress({ renderedFrames: 240, encodedFrames: 120 }, 240, 20_000);
    expect(p.stage).toBe('encoding');
    expect(p.progress).toBeCloseTo(0.5);
  });

  it('clamps out-of-range values and omits eta at the very start', () => {
    const p = normalizeRenderProgress({ renderedFrames: -3, encodedFrames: 999 }, 100, 0);
    expect(p.renderedFrames).toBe(0);
    expect(p.encodedFrames).toBe(100);
    expect(p.etaSec).toBeUndefined();
  });

  it('bundling and done helpers', () => {
    expect(bundlingProgress(50)).toMatchObject({ stage: 'bundling', progress: 0.5 });
    expect(bundlingProgress(500).progress).toBe(1);
    expect(doneProgress(10)).toMatchObject({ stage: 'done', progress: 1, renderedFrames: 10 });
  });
});

describe('formatProgressLine', () => {
  it('renders a single line with stage, percent, frames and eta', () => {
    const line = formatProgressLine(
      normalizeRenderProgress({ renderedFrames: 120, encodedFrames: 100 }, 240, 8_000),
      10,
    );
    expect(line).not.toContain('\n');
    expect(line).toContain('rendering');
    expect(line).toContain('[#####-----]');
    expect(line).toContain(' 50.0%');
    expect(line).toContain('120/240 fr');
    expect(line).toContain('ETA');
  });
});

describe('defaultConcurrency', () => {
  it('is cores/2 clamped to 1..4', () => {
    expect(defaultConcurrency(1)).toBe(1);
    expect(defaultConcurrency(2)).toBe(1);
    expect(defaultConcurrency(4)).toBe(2);
    expect(defaultConcurrency(8)).toBe(4);
    expect(defaultConcurrency(28)).toBe(4);
  });
});
