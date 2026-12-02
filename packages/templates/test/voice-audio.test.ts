import { describe, expect, it } from 'vitest';
import { exampleSpec, getSceneTimeline } from '@geovideo/scene-spec';
import type { VideoSpec } from '@geovideo/scene-spec';
import {
  DUCK_RAMP_SEC,
  MUSIC_DUCK_FACTOR,
  getDuckEnvelope,
  getMusicVolume,
  getNarrationClips,
  getSpeechWindows,
} from '../src/audio.js';
import {
  getCreditWindow,
  getCueState,
  getSubtitleInset,
  getSubtitleLayout,
  subtitlesEnabled,
} from '../src/subtitles-layout.js';

const toStatic = (p: string) => `/static/${p}`;
const fps = 30;
const ramp = Math.round(DUCK_RAMP_SEC * fps); // 8 frames (0.25 s at 30 fps, rounded)

function voiced(): VideoSpec {
  const spec: VideoSpec = structuredClone(exampleSpec);
  spec.assets.push(
    { id: 'vo-intro-globe', kind: 'audio', url: 'generated/a.m4a' },
    { id: 'vo-location', kind: 'audio', url: 'generated/b.m4a' },
  );
  spec.scenes[0]!.narrationAudio = { assetId: 'vo-intro-globe', offsetSec: 0.3, durationSec: 4 };
  spec.scenes[1]!.narrationAudio = { assetId: 'vo-location', offsetSec: 0.3, durationSec: 3 };
  spec.audio = { ...spec.audio!, credits: ['Giọng đọc: Piper TTS – VAIS-1000 (CC BY 4.0)'] };
  return spec;
}

describe('getDuckEnvelope', () => {
  const windows = [{ startFrame: 100, endFrame: 200 }];

  it('is 0 far from speech and 1 during speech', () => {
    expect(getDuckEnvelope(0, windows, fps)).toBe(0);
    expect(getDuckEnvelope(100 - ramp, windows, fps)).toBe(0);
    expect(getDuckEnvelope(100, windows, fps)).toBe(1);
    expect(getDuckEnvelope(150, windows, fps)).toBe(1);
    expect(getDuckEnvelope(200, windows, fps)).toBe(1);
    expect(getDuckEnvelope(200 + ramp, windows, fps)).toBe(0);
    expect(getDuckEnvelope(1000, windows, fps)).toBe(0);
  });

  it('ramps linearly over 0.25 s before the first word and after the last', () => {
    expect(getDuckEnvelope(100 - ramp / 2, windows, fps)).toBeCloseTo(0.5, 6);
    expect(getDuckEnvelope(200 + ramp / 2, windows, fps)).toBeCloseTo(0.5, 6);
    let last = 0;
    for (let f = 100 - ramp; f <= 100; f++) {
      const v = getDuckEnvelope(f, windows, fps);
      expect(v).toBeGreaterThanOrEqual(last);
      last = v;
    }
  });

  it('combines windows with max (no un-ducking between close sentences)', () => {
    const two = [
      { startFrame: 100, endFrame: 200 },
      { startFrame: 204, endFrame: 300 },
    ];
    expect(getDuckEnvelope(202, two, fps)).toBeGreaterThan(0.5);
    const far = [
      { startFrame: 100, endFrame: 200 },
      { startFrame: 400, endFrame: 500 },
    ];
    expect(getDuckEnvelope(300, far, fps)).toBe(0);
  });

  it('is 0 without windows', () => {
    expect(getDuckEnvelope(50, [], fps)).toBe(0);
  });
});

describe('getMusicVolume with speech envelope', () => {
  const total = 1000;
  it('ducks to 40 % only while speaking', () => {
    expect(getMusicVolume(500, total, fps, 0.6, false, 0)).toBeCloseTo(0.6, 6);
    expect(getMusicVolume(500, total, fps, 0.6, false, 1)).toBeCloseTo(0.6 * MUSIC_DUCK_FACTOR, 6);
    expect(getMusicVolume(500, total, fps, 0.6, false, 0.5)).toBeCloseTo(0.6 * 0.7, 6);
  });

  it('the legacy global duck wins and is not applied twice', () => {
    expect(getMusicVolume(500, total, fps, 0.6, true, 1)).toBeCloseTo(0.6 * MUSIC_DUCK_FACTOR, 6);
    expect(getMusicVolume(500, total, fps, 0.6, true, 0)).toBeCloseTo(0.6 * MUSIC_DUCK_FACTOR, 6);
  });

  it('keeps the fade envelope', () => {
    expect(getMusicVolume(0, total, fps, 0.6, false, 1)).toBe(0);
  });
});

describe('getNarrationClips / getSpeechWindows', () => {
  it('places clips at scene start + offset from the timeline (transition overlap included)', () => {
    const spec = voiced();
    const clips = getNarrationClips(spec, toStatic);
    expect(clips.map((c) => c.sceneId)).toEqual([spec.scenes[0]!.id, spec.scenes[1]!.id]);
    const t = getSceneTimeline(spec);
    expect(clips[0]!.startFrame).toBe(Math.round((t[0]!.startSec + 0.3) * fps)); // 9
    expect(clips[1]!.startFrame).toBe(Math.round((t[1]!.startSec + 0.3) * fps)); // (6-1+0.3)*30 = 159
    expect(clips[1]!.startFrame).toBe(159);
    expect(clips[0]!.src).toBe('/static/generated/a.m4a');
    expect(clips[0]!.durationInFrames).toBe(4 * fps + 2);
  });

  it('skips scenes whose asset id is unknown and scenes without audio', () => {
    const spec = voiced();
    spec.scenes[1]!.narrationAudio!.assetId = 'ghost';
    expect(getNarrationClips(spec, toStatic)).toHaveLength(1);
    expect(getNarrationClips(exampleSpec, toStatic)).toEqual([]);
  });

  it('speech windows cover exactly the audible part of each clip', () => {
    const w = getSpeechWindows(voiced(), toStatic);
    expect(w).toEqual([
      { startFrame: 9, endFrame: 9 + 4 * fps },
      { startFrame: 159, endFrame: 159 + 3 * fps },
    ]);
  });
});

describe('getCueState', () => {
  const cues = [
    { sceneId: 'a', startSec: 1, endSec: 2, text: 'một' },
    { sceneId: 'a', startSec: 2, endSec: 3, text: 'hai' },
    { sceneId: 'a', startSec: 5, endSec: 6, text: 'ba' },
  ];

  it('returns the cue covering the frame, none outside', () => {
    expect(getCueState(cues, 0, fps)).toBeNull();
    expect(getCueState(cues, 45, fps)?.cue.text).toBe('một');
    expect(getCueState(cues, 75, fps)?.cue.text).toBe('hai');
    expect(getCueState(cues, 120, fps)).toBeNull();
    expect(getCueState(cues, 180, fps)).toBeNull(); // end is exclusive
  });

  it('fades in/out on isolated edges but not between touching cues', () => {
    expect(getCueState(cues, 30, fps)!.opacity).toBe(0); // first frame of "một": fading in
    expect(getCueState(cues, 45, fps)!.opacity).toBe(1);
    expect(getCueState(cues, 59, fps)!.opacity).toBe(1); // touches the next: no fade-out
    expect(getCueState(cues, 60, fps)!.opacity).toBe(1); // touches the previous: no fade-in
    expect(getCueState(cues, 89, fps)!.opacity).toBeLessThan(1); // "hai" is followed by a gap
    expect(getCueState(cues, 150, fps)!.opacity).toBe(0);
  });
});

describe('getSubtitleLayout', () => {
  it('scales with the short edge and keeps the box above the map attribution', () => {
    const hd = getSubtitleLayout(1920, 1080);
    const small = getSubtitleLayout(1280, 720);
    expect(hd.orientation).toBe('landscape');
    expect(hd.fontSize).toBeCloseTo(40);
    expect(small.fontSize).toBeCloseTo(40 * (720 / 1080));
    // attribution: 12 u from the bottom, ~28 u tall -> the box starts above 40 u
    expect(hd.bottom).toBeGreaterThanOrEqual(56);
    // centred box that does not reach the right-hand corner where the attribution lives
    expect(hd.maxWidth).toBeLessThan(1920 * 0.7);
  });

  it('portrait keeps the text inside the frame and clear of the bottom UI zone', () => {
    const p = getSubtitleLayout(1080, 1920);
    expect(p.orientation).toBe('portrait');
    expect(p.maxWidth).toBeLessThanOrEqual(1080 - 2 * 40);
    expect(p.bottom).toBeGreaterThanOrEqual(200);
    // 42 characters at ~0.58 em must fit one line
    expect(42 * 0.58 * p.fontSize + 2 * p.paddingX).toBeLessThanOrEqual(p.maxWidth + 40);
  });

  it('lifts the subtitle above the photo caption bar', () => {
    expect(getSubtitleLayout(1920, 1080, 'photo_kenburns').bottom).toBeGreaterThan(
      getSubtitleLayout(1920, 1080, 'amenities_grid').bottom + 100,
    );
    expect(getSubtitleLayout(1080, 1920, 'photo_kenburns').bottom).toBeGreaterThan(
      getSubtitleLayout(1080, 1920, 'amenities_grid').bottom,
    );
  });
});

describe('price_cta and the inset for full-frame scenes', () => {
  it('hides the subtitle on the closing card only', () => {
    expect(getSubtitleLayout(1920, 1080, 'price_cta').hidden).toBe(true);
    expect(getSubtitleLayout(1920, 1080, 'photo_kenburns', { hasCaptions: true }).hidden).toBe(
      true,
    );
    expect(getSubtitleLayout(1920, 1080, 'photo_kenburns').hidden).toBe(false);
    expect(getSubtitleLayout(1920, 1080, 'amenities_grid').hidden).toBe(false);
    expect(getSubtitleLayout(1920, 1080).hidden).toBe(false);
  });

  it('reserves the subtitle box height (+ gap) for scenes that have narration', () => {
    const scene = { type: 'amenities_grid' as const, narrationAudio: {} };
    const inset = getSubtitleInset({}, scene, 1920, 1080);
    const l = getSubtitleLayout(1920, 1080, 'amenities_grid');
    expect(inset).toBeGreaterThan(l.bottom + 2 * l.fontSize * l.lineHeight);
    expect(inset).toBeLessThan(260);
    expect(getSubtitleInset({}, scene, 1080, 1920)).toBeGreaterThan(inset);
  });

  it('is 0 without narration audio, with subtitles off, or on the closing card', () => {
    expect(getSubtitleInset({}, { type: 'amenities_grid' }, 1920, 1080)).toBe(0);
    expect(
      getSubtitleInset(
        { audio: { musicVolume: 0.3, subtitles: false } },
        { type: 'amenities_grid', narrationAudio: {} },
        1920,
        1080,
      ),
    ).toBe(0);
    expect(getSubtitleInset({}, { type: 'price_cta', narrationAudio: {} }, 1920, 1080)).toBe(0);
  });
});

describe('credits and subtitle switch', () => {
  it('credit window is the last price_cta scene, after its entrance', () => {
    const spec = voiced();
    const w = getCreditWindow(spec)!;
    const cta = getSceneTimeline(spec).at(-1)!;
    expect(w.startFrame).toBeGreaterThan(cta.startFrame);
    expect(w.endFrame).toBe(cta.endFrame);
    expect(w.lines).toEqual(['Giọng đọc: Piper TTS – VAIS-1000 (CC BY 4.0)']);
  });

  it('is null without credits (e.g. a provider that needs no attribution)', () => {
    const spec = voiced();
    delete spec.audio!.credits;
    expect(getCreditWindow(spec)).toBeNull();
  });

  it('falls back to the last scene when there is no price_cta', () => {
    const spec = voiced();
    spec.scenes = spec.scenes.filter((s) => s.type !== 'price_cta');
    const w = getCreditWindow(spec)!;
    expect(w.endFrame).toBe(getSceneTimeline(spec).at(-1)!.endFrame);
  });

  it('subtitles are on unless audio.subtitles is false', () => {
    expect(subtitlesEnabled({})).toBe(true);
    expect(subtitlesEnabled({ audio: { musicVolume: 0.3 } })).toBe(true);
    expect(subtitlesEnabled({ audio: { musicVolume: 0.3, subtitles: false } })).toBe(false);
  });
});
