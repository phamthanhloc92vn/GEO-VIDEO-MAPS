import { staticFile } from 'remotion';
import type { VideoSpec } from '@geovideo/scene-spec';
import { getSceneTimeline } from '@geovideo/scene-spec';
import { getAsset, resolveAssetUrl } from './assets.js';
import type { StaticFileResolver } from './assets.js';
import { rangeProgress } from './layout.js';

export const MUSIC_FADE_IN_SEC = 1;
export const MUSIC_FADE_OUT_SEC = 2;
/** Music level while a voiceover plays (fraction of `musicVolume`). */
export const MUSIC_DUCK_FACTOR = 0.4;

/** Linear fade envelope 0..1: 1 s in, 2 s out (shorter videos shrink both fades proportionally). */
export function getMusicFade(frame: number, totalFrames: number, fps: number): number {
  const total = Math.max(1, totalFrames);
  let fadeIn = MUSIC_FADE_IN_SEC * fps;
  let fadeOut = MUSIC_FADE_OUT_SEC * fps;
  if (fadeIn + fadeOut > total) {
    const k = total / (fadeIn + fadeOut);
    fadeIn *= k;
    fadeOut *= k;
  }
  const up = rangeProgress(frame, 0, fadeIn);
  const down = 1 - rangeProgress(frame, total - fadeOut, total);
  return Math.min(up, down);
}

/** Seconds the music takes to go down before speech starts and to come back after it ends. */
export const DUCK_RAMP_SEC = 0.25;

/** A stretch of narration on the absolute video timeline, in frames (end exclusive). */
export interface SpeechWindow {
  startFrame: number;
  endFrame: number;
}

/**
 * Ducking envelope 0..1 at a frame: 1 while any speech window is playing, ramping linearly from 0
 * over the `DUCK_RAMP_SEC` BEFORE a window starts (so the music is already down when the first word
 * arrives) and back to 0 over `DUCK_RAMP_SEC` after it ends. Overlapping/close windows combine with
 * max, so the music stays down between sentences that are less than two ramps apart.
 * Pure function of (frame, windows, fps).
 */
export function getDuckEnvelope(
  frame: number,
  windows: readonly SpeechWindow[],
  fps: number,
): number {
  const ramp = Math.max(1, Math.round(DUCK_RAMP_SEC * fps));
  let env = 0;
  for (const w of windows) {
    const rise = rangeProgress(frame, w.startFrame - ramp, w.startFrame);
    const fall = 1 - rangeProgress(frame, w.endFrame, w.endFrame + ramp);
    env = Math.max(env, Math.min(rise, fall));
    if (env >= 1) break;
  }
  return env;
}

/**
 * Final music volume (0..1) at a frame: base * fade * duck, where duck is
 *  - 0.4 for the whole video when `ducked` (a single global voiceover track), or
 *  - 1 - 0.6 * speechEnvelope otherwise (see getDuckEnvelope; 0 = no speech right now).
 */
export function getMusicVolume(
  frame: number,
  totalFrames: number,
  fps: number,
  baseVolume: number,
  ducked: boolean,
  speechEnvelope = 0,
): number {
  const duck = ducked ? MUSIC_DUCK_FACTOR : 1 - (1 - MUSIC_DUCK_FACTOR) * speechEnvelope;
  const v = baseVolume * getMusicFade(frame, totalFrames, fps) * duck;
  return Math.min(1, Math.max(0, v));
}

type NarrationSpec = Pick<VideoSpec, 'assets' | 'scenes'> & {
  meta: Pick<VideoSpec['meta'], 'fps'>;
};

export interface NarrationClip {
  sceneId: string;
  /** Resolved URL of the clip. */
  src: string;
  /** Absolute start frame: scene start + offset. */
  startFrame: number;
  durationInFrames: number;
}

/**
 * Per-scene narration clips placed on the absolute timeline (`getSceneTimeline`, so transition
 * overlaps are included). Scenes whose `narrationAudio` asset id is unknown are skipped.
 */
export function getNarrationClips(
  spec: NarrationSpec,
  toStatic: StaticFileResolver = staticFile,
): NarrationClip[] {
  const fps = spec.meta.fps;
  const timeline = getSceneTimeline(spec);
  const clips: NarrationClip[] = [];
  spec.scenes.forEach((scene, i) => {
    const na = scene.narrationAudio;
    const t = timeline[i];
    const asset = getAsset(spec, na?.assetId);
    if (!na || !t || !asset) return;
    clips.push({
      sceneId: scene.id,
      src: resolveAssetUrl(asset.url, toStatic),
      startFrame: Math.round((t.startSec + na.offsetSec) * fps),
      // +2 frames so that the encoder padding at the end of the clip is not cut
      durationInFrames: Math.max(1, Math.ceil(na.durationSec * fps)) + 2,
    });
  });
  return clips;
}

/** Speech windows (frames) of the narration clips that actually play. */
export function getSpeechWindows(
  spec: NarrationSpec,
  toStatic: StaticFileResolver = staticFile,
): SpeechWindow[] {
  return getNarrationClips(spec, toStatic).map((c) => ({
    startFrame: c.startFrame,
    endFrame: c.startFrame + c.durationInFrames - 2,
  }));
}

export interface AudioPlan {
  /** Resolved music URL; undefined when no music is configured or its asset id is unknown. */
  musicSrc?: string;
  /** Resolved voiceover URL (played at full volume from frame 0); undefined when absent/unknown. */
  voiceoverSrc?: string;
  /** Base music volume from the spec (default 0.3). */
  musicVolume: number;
  /** Music is ducked to 40 % while a (resolvable) voiceover exists. */
  ducked: boolean;
}

/** Reads `spec.audio` into a plan; unknown asset ids simply mean "no such track" (never throws). */
export function getAudioPlan(
  spec: Pick<VideoSpec, 'assets' | 'audio'>,
  toStatic: StaticFileResolver = staticFile,
): AudioPlan {
  const music = getAsset(spec, spec.audio?.musicAssetId);
  const voice = getAsset(spec, spec.audio?.voiceoverAssetId);
  const plan: AudioPlan = {
    musicVolume: spec.audio?.musicVolume ?? 0.3,
    ducked: voice !== undefined,
  };
  if (music) plan.musicSrc = resolveAssetUrl(music.url, toStatic);
  if (voice) plan.voiceoverSrc = resolveAssetUrl(voice.url, toStatic);
  return plan;
}
