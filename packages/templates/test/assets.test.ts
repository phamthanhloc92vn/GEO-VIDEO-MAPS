import { describe, expect, it } from 'vitest';
import { exampleSpec } from '@geovideo/scene-spec';
import {
  getAsset,
  getAssetUrl,
  isAbsoluteUrl,
  normalizeStaticPath,
  resolveAssetUrl,
} from '../src/assets.js';
import { getAudioPlan, getMusicFade, getMusicVolume, MUSIC_DUCK_FACTOR } from '../src/audio.js';

const toStatic = (p: string) => `/static/${p}`;

describe('resolveAssetUrl', () => {
  it('keeps http(s), protocol-relative, data and blob URLs unchanged', () => {
    for (const url of [
      'https://cdn.example.com/a.jpg',
      'http://example.com/a.png',
      '//cdn.example.com/a.png',
      'data:image/svg+xml;base64,AAAA',
      'blob:https://x/1',
    ]) {
      expect(isAbsoluteUrl(url)).toBe(true);
      expect(resolveAssetUrl(url, toStatic)).toBe(url);
    }
  });

  it('sends relative paths through staticFile (normalised)', () => {
    expect(resolveAssetUrl('sample/logo.svg', toStatic)).toBe('/static/sample/logo.svg');
    expect(resolveAssetUrl('./sample/logo.svg', toStatic)).toBe('/static/sample/logo.svg');
    expect(resolveAssetUrl('/sample/logo.svg', toStatic)).toBe('/static/sample/logo.svg');
    expect(resolveAssetUrl('sample\\logo.svg', toStatic)).toBe('/static/sample/logo.svg');
    expect(normalizeStaticPath('  ./a/b.png ')).toBe('a/b.png');
  });
});

describe('getAsset', () => {
  it('finds an asset by id and returns undefined for unknown / missing ids', () => {
    expect(getAsset(exampleSpec, 'logo')?.kind).toBe('logo');
    expect(getAsset(exampleSpec, 'nope')).toBeUndefined();
    expect(getAsset(exampleSpec, undefined)).toBeUndefined();
    expect(getAssetUrl(exampleSpec, 'photo-pool', toStatic)).toBe('/static/sample/ho-boi.svg');
    expect(getAssetUrl(exampleSpec, 'nope', toStatic)).toBeUndefined();
  });

  it('the example spec points at bundled sample files, not fake remote URLs', () => {
    for (const asset of exampleSpec.assets) expect(asset.url.startsWith('sample/')).toBe(true);
  });
});

describe('audio plan', () => {
  it('example: music only, no voiceover, no ducking', () => {
    const plan = getAudioPlan(exampleSpec, toStatic);
    expect(plan.musicSrc).toBe('/static/sample/nhac-nen.m4a');
    expect(plan.voiceoverSrc).toBeUndefined();
    expect(plan.ducked).toBe(false);
    expect(plan.musicVolume).toBe(exampleSpec.audio?.musicVolume);
  });

  it('voiceover present -> plays it and ducks the music', () => {
    const spec = {
      ...exampleSpec,
      assets: [...exampleSpec.assets, { id: 'vo', kind: 'audio' as const, url: 'sample/vo.mp3' }],
      audio: { ...exampleSpec.audio, musicVolume: 0.5, voiceoverAssetId: 'vo' },
    };
    const plan = getAudioPlan(spec, toStatic);
    expect(plan.voiceoverSrc).toBe('/static/sample/vo.mp3');
    expect(plan.ducked).toBe(true);
  });

  it('unknown asset ids and a missing audio block mean no audio, without throwing', () => {
    const unknown = {
      ...exampleSpec,
      audio: { musicAssetId: 'x', voiceoverAssetId: 'y', musicVolume: 0.3 },
    };
    const plan = getAudioPlan(unknown, toStatic);
    expect(plan.musicSrc).toBeUndefined();
    expect(plan.voiceoverSrc).toBeUndefined();
    expect(plan.ducked).toBe(false);
    const none = getAudioPlan({ assets: [] }, toStatic);
    expect(none.musicSrc).toBeUndefined();
    expect(none.musicVolume).toBe(0.3);
  });
});

describe('music volume curve', () => {
  const fps = 30;
  const total = 53 * fps;

  it('fades in over 1 s and out over 2 s', () => {
    expect(getMusicFade(0, total, fps)).toBe(0);
    expect(getMusicFade(15, total, fps)).toBeCloseTo(0.5, 6);
    expect(getMusicFade(30, total, fps)).toBe(1);
    expect(getMusicFade(total / 2, total, fps)).toBe(1);
    expect(getMusicFade(total - 60, total, fps)).toBe(1);
    expect(getMusicFade(total - 30, total, fps)).toBeCloseTo(0.5, 6);
    expect(getMusicFade(total, total, fps)).toBe(0);
  });

  it('scales by the base volume and ducks to 40 %', () => {
    expect(getMusicVolume(300, total, fps, 0.6, false)).toBeCloseTo(0.6, 6);
    expect(getMusicVolume(300, total, fps, 0.6, true)).toBeCloseTo(0.6 * MUSIC_DUCK_FACTOR, 6);
    expect(MUSIC_DUCK_FACTOR).toBe(0.4);
  });

  it('clamps to [0, 1] and survives very short videos', () => {
    expect(getMusicVolume(300, total, fps, 5, false)).toBe(1);
    const short = getMusicFade(5, 10, fps);
    expect(short).toBeGreaterThanOrEqual(0);
    expect(short).toBeLessThanOrEqual(1);
  });
});
