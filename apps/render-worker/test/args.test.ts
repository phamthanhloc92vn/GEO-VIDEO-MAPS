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
      resolveRoutes: false,
      voiceover: false,
      help: false,
    });
  });

  it('defaults composition to RealEstateVideo and leaves optionals unset', () => {
    const o = parseCliArgs(['--spec', 'example', '--out', 'x.mp4']);
    expect(o.composition).toBe('RealEstateVideo');
    expect(o.concurrency).toBeUndefined();
    expect(o.crf).toBeUndefined();
  });

  it('parses --voiceover (off by default)', () => {
    expect(parseCliArgs(['--spec', 's', '--out', 'o']).voiceover).toBe(false);
    expect(parseCliArgs(['--spec', 's', '--out', 'o', '--voiceover']).voiceover).toBe(true);
  });

  it('parses --resolve-routes (off by default)', () => {
    expect(parseCliArgs(['--spec', 's', '--out', 'o']).resolveRoutes).toBe(false);
    expect(parseCliArgs(['--spec', 's', '--out', 'o', '--resolve-routes']).resolveRoutes).toBe(
      true,
    );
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

describe('parseCliArgs: voice flags', () => {
  const base = ['--spec', 'example', '--out', 'x.mp4'];

  it('parses --voice-provider / --voice / --voice-speed with --voiceover', () => {
    const o = parseCliArgs([
      ...base,
      '--voiceover',
      '--voice-provider',
      'fptai',
      '--voice',
      'banmai',
      '--voice-speed=-1', // a negative value must be attached with "="
    ]);
    expect(o).toMatchObject({
      voiceover: true,
      voiceProvider: 'fptai',
      voice: 'banmai',
      voiceSpeed: -1,
    });
  });

  it('leaves the voice unset by default (Piper stays the default)', () => {
    const o = parseCliArgs([...base, '--voiceover']);
    expect(o.voiceProvider).toBeUndefined();
    expect(o.voice).toBeUndefined();
    expect(o.voiceSpeed).toBeUndefined();
  });

  it('rejects bad values and voice flags without --voiceover', () => {
    expect(() => parseCliArgs([...base, '--voiceover', '--voice-provider', 'azure'])).toThrow(
      /voice-provider/,
    );
    expect(() => parseCliArgs([...base, '--voiceover', '--voice-speed', '4'])).toThrow(
      /voice-speed/,
    );
    expect(() => parseCliArgs([...base, '--voiceover', '--voice-speed', 'x'])).toThrow(
      /voice-speed/,
    );
    expect(() => parseCliArgs([...base, '--voice', 'banmai'])).toThrow(/--voiceover/);
    expect(() => parseCliArgs([...base, '--voice-provider', 'fptai'])).toThrow(/--voiceover/);
  });
});
