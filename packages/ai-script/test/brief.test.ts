import { describe, expect, it } from 'vitest';
import { parseProjectBrief } from '../src/brief.js';
import { sakuraBrief } from './helpers.js';

const minimal = { name: 'A', address: 'B', description: 'C' };

describe('ProjectBriefSchema', () => {
  it('accepts the sample brief', () => {
    const b = sakuraBrief();
    expect(b.name).toBe('Sakura Riverside');
    expect(b.photos).toHaveLength(2);
    expect(b.milestones).toHaveLength(3);
  });

  it('applies defaults: 16:9 and 45 seconds', () => {
    const r = parseProjectBrief(minimal);
    expect(r.success && r.data.aspectRatio).toBe('16:9');
    expect(r.success && r.data.targetDurationSec).toBe(45);
  });

  it('requires name, address and description', () => {
    const r = parseProjectBrief({});
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(r.errors.map((e) => e.path).sort()).toEqual(['address', 'description', 'name']);
    }
  });

  it('trims text and rejects blank required fields', () => {
    const r = parseProjectBrief({ ...minimal, name: '   ' });
    expect(r.success).toBe(false);
    const ok = parseProjectBrief({ ...minimal, name: '  Sakura ' });
    expect(ok.success && ok.data.name).toBe('Sakura');
  });

  it.each([19, 121, 0, -5])('rejects targetDurationSec %s (20..120)', (n) => {
    expect(parseProjectBrief({ ...minimal, targetDurationSec: n }).success).toBe(false);
  });

  it.each([20, 45, 120])('accepts targetDurationSec %s', (n) => {
    expect(parseProjectBrief({ ...minimal, targetDurationSec: n }).success).toBe(true);
  });

  it('accepts the three aspect ratios only', () => {
    for (const a of ['16:9', '9:16', '1:1']) {
      expect(parseProjectBrief({ ...minimal, aspectRatio: a }).success).toBe(true);
    }
    expect(parseProjectBrief({ ...minimal, aspectRatio: '4:3' }).success).toBe(false);
  });

  it('validates location, colors, urls, dates and unknown keys', () => {
    expect(parseProjectBrief({ ...minimal, location: [106.7, 10.8] }).success).toBe(true);
    expect(parseProjectBrief({ ...minimal, location: [200, 10.8] }).success).toBe(false);
    expect(parseProjectBrief({ ...minimal, brand: { primaryColor: 'navy' } }).success).toBe(false);
    expect(parseProjectBrief({ ...minimal, brand: { primaryColor: '#0B3D6B' } }).success).toBe(
      true,
    );
    expect(parseProjectBrief({ ...minimal, qrUrl: 'not a url' }).success).toBe(false);
    expect(parseProjectBrief({ ...minimal, website: 'https://x.vn' }).success).toBe(true);
    expect(
      parseProjectBrief({
        ...minimal,
        milestones: [{ date: '2025/03/01', label: 'x', done: true }],
      }).success,
    ).toBe(false);
    expect(parseProjectBrief({ ...minimal, hotlin: '1' }).success).toBe(false);
  });

  it('validates nearby hints', () => {
    expect(
      parseProjectBrief({ ...minimal, nearby: [{ name: 'Ga', category: 'metro', mode: 'walk' }] })
        .success,
    ).toBe(true);
    expect(parseProjectBrief({ ...minimal, nearby: [{ name: 'Ga', mode: 'fly' }] }).success).toBe(
      false,
    );
  });

  it('reports issue paths like the VideoSpec parser', () => {
    const r = parseProjectBrief({ ...minimal, photos: [{ caption: 'x' }] });
    expect(!r.success && r.errors[0]?.path).toBe('photos.0.url');
  });
});
