import { describe, expect, it } from 'vitest';
import { parseCliArgs } from '../src/args.js';

describe('parseCliArgs', () => {
  it('parses required and optional flags', () => {
    const o = parseCliArgs([
      '--spec',
      'a.json',
      '--out',
      'x.mp4',
      '--composition',
      'GlobeZoomOnly',
      '--concurrency',
      '3',
      '--crf',
      '20',
    ]);
    expect(o).toEqual({
      spec: 'a.json',
      out: 'x.mp4',
      composition: 'GlobeZoomOnly',
      concurrency: 3,
      crf: 20,
      help: false,
    });
  });

  it('defaults composition to RealEstateVideo and leaves optionals unset', () => {
    const o = parseCliArgs(['--spec', 'example', '--out', 'x.mp4']);
    expect(o.composition).toBe('RealEstateVideo');
    expect(o.concurrency).toBeUndefined();
    expect(o.crf).toBeUndefined();
  });

  it('supports --help without other args', () => {
    expect(parseCliArgs(['-h']).help).toBe(true);
  });

  it('reports missing required flags', () => {
    expect(() => parseCliArgs(['--out', 'x.mp4'])).toThrow(/--spec/);
    expect(() => parseCliArgs(['--spec', 'example'])).toThrow(/--out/);
  });

  it('rejects bad numbers and unknown flags', () => {
    const base = ['--spec', 's', '--out', 'o'];
    expect(() => parseCliArgs([...base, '--concurrency', '0'])).toThrow(/concurrency/);
    expect(() => parseCliArgs([...base, '--crf', 'abc'])).toThrow(/crf/);
    expect(() => parseCliArgs([...base, '--nope'])).toThrow();
  });
});
