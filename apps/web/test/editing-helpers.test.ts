import { describe, expect, it } from 'vitest';
import { exampleSpec } from '@geovideo/scene-spec';
import type { VideoSpec } from '@geovideo/scene-spec';
import {
  emptyToUndefined,
  formatNumber,
  formatRadiusList,
  normalizeUrl,
  parseLngLat,
  parseNumber,
  parseRadiusList,
} from '../src/lib/form-helpers.js';
import { countWords, narrationHint, narrationStats } from '../src/lib/narration.js';
import { updateScene } from '../src/lib/spec-edit.js';
import { checkSpec } from '../src/lib/spec-validate.js';

describe('number and list parsing (form -> spec values)', () => {
  it('accepts Vietnamese decimal commas', () => {
    expect(parseNumber('1,5')).toBe(1.5);
    expect(parseNumber(' 2.25 ')).toBe(2.25);
    expect(parseNumber('abc')).toBeUndefined();
    expect(parseNumber('')).toBeUndefined();
    expect(formatNumber(1.5)).toBe('1,5');
  });

  it('parses radius rings: positive, unique, sorted', () => {
    expect(parseRadiusList('5, 1, 3')).toEqual([1, 3, 5]);
    expect(parseRadiusList('0,5; 1')).toEqual([0.5, 1]);
    expect(parseRadiusList('-2, 0, x')).toBeUndefined();
    expect(parseRadiusList('')).toBeUndefined();
    expect(formatRadiusList([0.5, 1, 3])).toBe('0,5, 1, 3');
  });

  it('parses and range-checks coordinates', () => {
    expect(parseLngLat('106.7655, 10.8467')).toEqual([106.7655, 10.8467]);
    expect(parseLngLat('106.7655 10.8467')).toEqual([106.7655, 10.8467]);
    expect(parseLngLat('200, 10')).toBeNull();
    expect(parseLngLat('10')).toBeNull();
  });

  it('empty text means "unset" and urls get https', () => {
    expect(emptyToUndefined('  ')).toBeUndefined();
    expect(emptyToUndefined('x')).toBe('x');
    expect(normalizeUrl('example.com/a')).toBe('https://example.com/a');
    expect(normalizeUrl('http://a.vn')).toBe('http://a.vn');
    expect(normalizeUrl('')).toBeUndefined();
  });
});

describe('form -> spec mapping per scene type produces a valid spec', () => {
  const spec: VideoSpec = structuredClone(exampleSpec);
  const apply = (id: string, patch: Record<string, unknown>) => {
    const out = updateScene(spec, id, patch);
    const c = checkSpec(out);
    expect(c.ok ? [] : c.issues).toEqual([]);
    return out.scenes.find((s) => s.id === id);
  };

  it('globe: label cleared, target moved', () => {
    const s = apply('intro-globe', { label: emptyToUndefined(''), target: [105.8, 21.0] });
    expect(s && 'label' in s).toBe(false);
  });
  it('location: radius rings from text, empty clears them', () => {
    const s = apply('location', { showRadiusKm: parseRadiusList('1, 2,5') });
    expect(s?.type === 'location_highlight' && s.showRadiusKm).toEqual([1, 2.5]);
    const c = apply('location', { showRadiusKm: parseRadiusList('') });
    expect(c && 'showRadiusKm' in c).toBe(false);
  });
  it('connectivity: destination category, mode and minutes', () => {
    const conn = spec.scenes.find((s) => s.type === 'connectivity');
    if (conn?.type !== 'connectivity') throw new Error('example has no connectivity scene');
    const destinations = conn.destinations.map((d, i) =>
      i === 0
        ? {
            ...d,
            category: 'school' as const,
            mode: 'walk' as const,
            travelMinutes: parseNumber('12'),
          }
        : d,
    );
    apply('connectivity', { destinations });
  });
  it('amenities: items with and without icon', () => {
    apply('amenities', {
      title: 'Tiện ích',
      items: [{ name: 'Hồ bơi', icon: 'pool' }, { name: 'Sân tennis' }],
    });
  });
  it('photos: asset ids and captions', () => {
    apply('interior', { assetIds: ['photo-pool'], captions: undefined });
  });
  it('floorplan, progress and cta fields', () => {
    apply('floorplan', { title: undefined, areaText: '75 m²' });
    apply('progress', { milestones: [{ date: '2027-01-31', label: 'Bàn giao', done: false }] });
    apply('cta', { qrUrl: normalizeUrl('nhadat.vn/du-an'), hotline: '1900 1234' });
  });
  it('an invalid value is reported with a Vietnamese message and place', () => {
    const out = updateScene(spec, 'cta', { qrUrl: 'khong-phai-url' });
    const c = checkSpec(out);
    expect(c.ok).toBe(false);
    if (!c.ok) {
      expect(c.issues[0]?.where).toMatch(/Scene 8/);
      expect(c.issues[0]?.message).toMatch(/Đường dẫn/);
    }
  });
});

describe('narration words per second hint', () => {
  it('counts Vietnamese words, ignoring punctuation-only tokens', () => {
    expect(countWords('Chào mừng bạn - đến với dự án!')).toBe(7);
    expect(countWords('')).toBe(0);
    expect(countWords(undefined)).toBe(0);
  });

  it('levels: ok <= 2.5, tight <= 3, over above', () => {
    const words = (n: number) => Array.from({ length: n }, () => 'từ').join(' ');
    expect(narrationStats('', 6).level).toBe('empty');
    expect(narrationStats(words(15), 6)).toMatchObject({
      level: 'ok',
      wordsPerSec: 2.5,
      maxWords: 15,
    });
    expect(narrationStats(words(17), 6).level).toBe('tight');
    expect(narrationStats(words(19), 6).level).toBe('over');
    expect(narrationStats(words(19), 6).suggestedSec).toBe(8);
  });

  it('writes a Vietnamese hint with the limits', () => {
    const hint = narrationHint(narrationStats(Array.from({ length: 20 }, () => 'từ').join(' '), 6));
    expect(hint).toMatch(/quá nhanh/);
    expect(hint).toMatch(/15 từ/);
  });
});
