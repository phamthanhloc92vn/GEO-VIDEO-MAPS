import { describe, expect, it } from 'vitest';
import { ICON_NAMES, ICON_PATHS, normalizeIconKey, resolveIconName } from '../src/icons/index.js';
import { darken, hexToRgb, mixHex, withAlpha } from '../src/color.js';

describe('icon set', () => {
  it('has every required amenity icon plus generic star/check', () => {
    for (const name of [
      'pool',
      'dumbbell',
      'tree',
      'school',
      'shop',
      'shield',
      'parking',
      'playground',
      'bbq',
      'spa',
      'garden',
      'wifi',
      'elevator',
      'cafe',
      'hospital',
      'star',
      'check',
    ]) {
      expect(ICON_NAMES).toContain(name);
    }
    for (const name of ICON_NAMES) {
      expect(ICON_PATHS[name].length).toBeGreaterThan(0);
      for (const d of ICON_PATHS[name]) expect(d.startsWith('M')).toBe(true);
    }
  });

  it('resolves exact names, aliases and Vietnamese names', () => {
    expect(resolveIconName('pool')).toBe('pool');
    expect(resolveIconName('Gym')).toBe('dumbbell');
    expect(resolveIconName('park')).toBe('tree');
    expect(resolveIconName('Hồ bơi')).toBe('pool');
    expect(resolveIconName('Thang máy')).toBe('elevator');
    expect(resolveIconName('Cà phê')).toBe('cafe');
    expect(resolveIconName('Bãi đỗ xe')).toBe('parking');
    expect(normalizeIconKey('Đường-Đi 1')).toBe('duongdi1');
  });

  it('falls back to the generic star for unknown, empty or missing names', () => {
    expect(resolveIconName(undefined)).toBe('star');
    expect(resolveIconName('')).toBe('star');
    expect(resolveIconName('khong-co-icon-nay')).toBe('star');
  });
});

describe('color helpers', () => {
  it('parses hex, applies alpha, mixes and darkens', () => {
    expect(hexToRgb('#0B3D6B')).toEqual([11, 61, 107]);
    expect(hexToRgb('#fff')).toEqual([255, 255, 255]);
    expect(hexToRgb('nonsense')).toEqual([0, 0, 0]);
    expect(withAlpha('#0B3D6B', 0.4)).toBe('rgba(11, 61, 107, 0.4)');
    expect(mixHex('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(darken('#ffffff', 1)).toBe('#000000');
  });
});
