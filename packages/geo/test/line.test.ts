import { describe, expect, it } from 'vitest';
import type { LngLat } from '@geovideo/scene-spec';
import {
  arcLine,
  bearingDeg,
  haversineKm,
  lineLengthKm,
  pointAlongLine,
  simplifyLine,
  sliceLineByFraction,
} from '../src/index.js';

const A: LngLat = [106.7655, 10.8467];
const B: LngLat = [106.7745, 10.8475];
const C: LngLat = [106.7745, 10.8575];
/** An L-shaped path: A -> B (east) -> C (north). */
const L: LngLat[] = [A, B, C];

describe('lineLengthKm', () => {
  it('sums the haversine segments', () => {
    expect(lineLengthKm(L)).toBeCloseTo(haversineKm(A, B) + haversineKm(B, C), 10);
  });
  it('is 0 for empty and single-point lines', () => {
    expect(lineLengthKm([])).toBe(0);
    expect(lineLengthKm([A])).toBe(0);
  });
});

describe('sliceLineByFraction', () => {
  it('t=0 gives a zero-length line at the start (2 points)', () => {
    const s = sliceLineByFraction(L, 0);
    expect(s).toEqual([A, A]);
    expect(lineLengthKm(s)).toBe(0);
  });

  it('t=1 gives a copy of the whole line', () => {
    const s = sliceLineByFraction(L, 1);
    expect(s).toEqual(L);
    expect(s).not.toBe(L);
    expect(s[0]).not.toBe(L[0]);
  });

  it('clamps t outside 0..1 and treats NaN as 0', () => {
    expect(sliceLineByFraction(L, -3)).toEqual(sliceLineByFraction(L, 0));
    expect(sliceLineByFraction(L, 7)).toEqual(L);
    expect(sliceLineByFraction(L, Number.NaN)).toEqual(sliceLineByFraction(L, 0));
  });

  it('has length equal to t * total for every t (also inside the 2nd segment)', () => {
    const total = lineLengthKm(L);
    for (const t of [0.05, 0.25, 0.5, 0.75, 0.99]) {
      expect(lineLengthKm(sliceLineByFraction(L, t))).toBeCloseTo(t * total, 4);
    }
  });

  it('interpolates the last point inside the segment and keeps earlier vertices', () => {
    const total = lineLengthKm(L);
    const t = (haversineKm(A, B) * 0.5) / total;
    const s = sliceLineByFraction(L, t);
    expect(s).toHaveLength(2);
    expect(s[0]).toEqual(A);
    expect(s[1]![0]).toBeCloseTo((A[0] + B[0]) / 2, 6);
    expect(s[1]![1]).toBeCloseTo((A[1] + B[1]) / 2, 6);
    const s2 = sliceLineByFraction(L, 0.9);
    expect(s2).toHaveLength(3);
    expect(s2[1]).toEqual(B);
  });

  it('is monotonic: larger t never gives a shorter line', () => {
    let prev = -1;
    for (let i = 0; i <= 50; i++) {
      const len = lineLengthKm(sliceLineByFraction(L, i / 50));
      expect(len).toBeGreaterThanOrEqual(prev - 1e-12);
      prev = len;
    }
  });

  it('works for 2-point lines', () => {
    const s = sliceLineByFraction([A, B], 0.25);
    expect(s).toHaveLength(2);
    expect(haversineKm(A, s[1]!)).toBeCloseTo(haversineKm(A, B) * 0.25, 5);
  });

  it('handles degenerate lines', () => {
    expect(sliceLineByFraction([], 0.5)).toEqual([]);
    expect(sliceLineByFraction([A], 0.5)).toEqual([A]);
    expect(sliceLineByFraction([A, A], 0.5)).toEqual([A, A]);
    expect(sliceLineByFraction([A, A, A], 1)).toEqual([A, A]);
  });

  it('skips duplicate points without NaN', () => {
    const s = sliceLineByFraction([A, A, B, B], 0.5);
    for (const p of s) expect(Number.isFinite(p[0]) && Number.isFinite(p[1])).toBe(true);
    expect(lineLengthKm(s)).toBeCloseTo(haversineKm(A, B) / 2, 5);
  });

  it('does not mutate its input', () => {
    const before = structuredClone(L);
    sliceLineByFraction(L, 0.4);
    expect(L).toEqual(before);
  });
});

describe('pointAlongLine', () => {
  it('returns the endpoints at 0 and 1 and the vertex at the right fraction', () => {
    expect(pointAlongLine(L, 0)).toEqual(A);
    expect(pointAlongLine(L, 1)).toEqual(C);
    const t = haversineKm(A, B) / lineLengthKm(L);
    const p = pointAlongLine(L, t)!;
    expect(p[0]).toBeCloseTo(B[0], 6);
    expect(p[1]).toBeCloseTo(B[1], 6);
  });
  it('is the last point of the slice', () => {
    for (const t of [0.1, 0.5, 0.8]) {
      const s = sliceLineByFraction(L, t);
      expect(pointAlongLine(L, t)).toEqual(s[s.length - 1]);
    }
  });
  it('handles degenerate lines and clamping', () => {
    expect(pointAlongLine([], 0.5)).toBeNull();
    expect(pointAlongLine([A], 0.5)).toEqual(A);
    expect(pointAlongLine([A, A], 0.5)).toEqual(A);
    expect(pointAlongLine(L, -1)).toEqual(A);
    expect(pointAlongLine(L, 2)).toEqual(C);
  });
});

describe('simplifyLine', () => {
  it('drops collinear points but keeps both endpoints', () => {
    const line: LngLat[] = [];
    for (let i = 0; i <= 10; i++) line.push([106.7 + i * 0.001, 10.8]);
    expect(simplifyLine(line, 5)).toEqual([line[0], line[10]]);
  });

  it('keeps corners larger than the tolerance and removes small wiggles', () => {
    // 0.0001 deg of lat is about 11 m
    const line: LngLat[] = [
      [106.7, 10.8],
      [106.701, 10.80002], // ~2 m off the chord
      [106.702, 10.8],
      [106.703, 10.8],
      [106.703, 10.801], // ~110 m corner
      [106.703, 10.802],
    ];
    const s = simplifyLine(line, 15);
    expect(s[0]).toEqual(line[0]);
    expect(s[s.length - 1]).toEqual(line[5]);
    expect(s).toContainEqual(line[3]);
    expect(s).not.toContainEqual(line[1]);
    expect(s.length).toBeLessThan(line.length);
  });

  it('returns an ordered subset of the input and barely changes the length', () => {
    const line: LngLat[] = Array.from({ length: 200 }, (_, i) => [
      106.7 + i * 0.0002,
      10.8 + 0.002 * Math.sin(i / 12),
    ]);
    const s = simplifyLine(line, 15);
    expect(s.length).toBeLessThan(line.length);
    let cursor = 0;
    for (const p of s) {
      const idx = line.findIndex((q, i) => i >= cursor && q[0] === p[0] && q[1] === p[1]);
      expect(idx).toBeGreaterThanOrEqual(cursor);
      cursor = idx;
    }
    expect(Math.abs(lineLengthKm(s) - lineLengthKm(line)) / lineLengthKm(line)).toBeLessThan(0.02);
  });

  it('tolerance 0 and tiny lines return copies', () => {
    expect(simplifyLine(L, 0)).toEqual(L);
    expect(simplifyLine(L, 0)).not.toBe(L);
    expect(simplifyLine([A, B], 100)).toEqual([A, B]);
    expect(simplifyLine([A], 100)).toEqual([A]);
    expect(simplifyLine([], 100)).toEqual([]);
  });

  it('a closed loop does not collapse', () => {
    const loop: LngLat[] = [A, B, C, [A[0], C[1]], A];
    expect(simplifyLine(loop, 15).length).toBeGreaterThanOrEqual(4);
  });
});

describe('arcLine', () => {
  const TO: LngLat = [106.652, 10.8185];

  it('has exact endpoints and segments + 1 points', () => {
    const a = arcLine(A, TO, { segments: 32 });
    expect(a).toHaveLength(33);
    expect(a[0]).toEqual(A);
    expect(a[32]).toEqual(TO);
    expect(arcLine(A, B)).toHaveLength(49);
    expect(arcLine(A, B, { segments: 0 })).toHaveLength(2);
  });

  it('is longer than the chord but not absurdly so', () => {
    const chord = haversineKm(A, TO);
    const len = lineLengthKm(arcLine(A, TO, { curvature: 0.2 }));
    expect(len).toBeGreaterThan(chord);
    expect(len).toBeLessThan(chord * 1.12);
    expect(lineLengthKm(arcLine(A, TO, { curvature: 0 }))).toBeCloseTo(chord, 1);
  });

  it('bows right for positive curvature and left for negative', () => {
    const east: LngLat = [A[0] + 0.1, A[1]];
    const mid = (curv: number) => arcLine(A, east, { curvature: curv, segments: 40 })[20] as LngLat;
    expect(mid(0.2)[1]).toBeLessThan(A[1]); // right of eastward travel is south
    expect(mid(-0.2)[1]).toBeGreaterThan(A[1]);
    expect(Math.abs(mid(0)[1] - A[1])).toBeLessThan(1e-6);
    expect(bearingDeg(A, east)).toBeGreaterThan(80);
  });

  it('reversing the endpoints with negated curvature gives the same shape', () => {
    const fwd = arcLine(A, TO, { curvature: 0.2, segments: 20 });
    const back = arcLine(TO, A, { curvature: -0.2, segments: 20 }).reverse();
    fwd.forEach((p, i) => {
      expect(p[0]).toBeCloseTo((back[i] as LngLat)[0], 8);
      expect(p[1]).toBeCloseTo((back[i] as LngLat)[1], 8);
    });
  });

  it('is deterministic and handles identical endpoints', () => {
    expect(arcLine(A, B)).toEqual(arcLine(A, B));
    const d = arcLine(A, A, { segments: 4 });
    expect(d).toHaveLength(5);
    for (const p of d) {
      expect(p[0]).toBeCloseTo(A[0], 9);
      expect(p[1]).toBeCloseTo(A[1], 9);
    }
  });
});
