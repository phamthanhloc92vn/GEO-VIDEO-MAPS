import type { SceneType, VideoSpec } from '@geovideo/scene-spec';
import { getSceneTimeline } from '@geovideo/scene-spec';
import type { SubtitleCue } from '@geovideo/voiceover/subtitles';
import { getOrientation, getUnit, rangeProgress } from './layout.js';
import type { Orientation } from './layout.js';

/** Fade in/out of a subtitle cue (only where it does not touch the previous/next cue). */
export const SUBTITLE_FADE_SEC = 0.12;

export interface CueState {
  cue: SubtitleCue;
  /** 0..1 */
  opacity: number;
}

/**
 * The cue shown at an absolute frame (cue.start <= frame < cue.end, rounded to frames) with its
 * opacity. Cues that touch (contiguous timing) cross over without a dip: fades are only applied
 * on a side that has no neighbouring cue within one frame.
 */
export function getCueState(
  cues: readonly SubtitleCue[],
  frame: number,
  fps: number,
): CueState | null {
  const at = (sec: number) => Math.round(sec * fps);
  const index = cues.findIndex((c) => frame >= at(c.startSec) && frame < at(c.endSec));
  const cue = cues[index];
  if (!cue) return null;
  const start = at(cue.startSec);
  const end = at(cue.endSec);
  const fade = Math.max(1, Math.round(SUBTITLE_FADE_SEC * fps));
  const prev = cues[index - 1];
  const next = cues[index + 1];
  const touchesPrev = prev !== undefined && start - at(prev.endSec) <= 1;
  const touchesNext = next !== undefined && at(next.startSec) - end <= 1;
  const fadeIn = touchesPrev ? 1 : rangeProgress(frame, start, start + fade);
  const fadeOut = touchesNext ? 1 : 1 - rangeProgress(frame, end - fade, end);
  return { cue, opacity: Math.min(fadeIn, fadeOut) };
}

export interface SubtitleLayout {
  /** px */
  fontSize: number;
  lineHeight: number;
  paddingX: number;
  paddingY: number;
  radius: number;
  /** Distance from the bottom edge of the frame to the bottom of the subtitle box. */
  bottom: number;
  /** Max width of the box (text wraps / balances inside). */
  maxWidth: number;
  orientation: Orientation;
  /** The closing card shows no burned-in subtitle (its content is the message; see below). */
  hidden: boolean;
}

/**
 * Subtitle box geometry. Everything is `n * unit` (unit = short edge / 1080), like the scenes.
 *
 *  - landscape / square: bottom centre, 64-70 u above the bottom edge. The map attribution sits in
 *    the bottom-right corner (12 u from the bottom, ~28 u tall), so the box bottom (>= 56 u) stays
 *    above it and the box is centred (max width 62% of the frame) rather than reaching the corner.
 *  - portrait (9:16): 40 u side margins, 230 u above the bottom (clear of the usual short-video UI).
 *  - photo scene: its caption bar occupies 96-~205 u (landscape) / 190-~360 u (portrait, the caption wraps) from the
 *    bottom, so the subtitle moves above it instead of covering it.
 *  - price_cta: the closing card is a full-screen layout (price, hotline, address, QR) whose
 *    content ends ~190 u above the bottom edge, only ~20 u above where a subtitle would start, and
 *    its text IS the message, so the subtitle is hidden there (the cue stays in the SRT) and the
 *    credit line owns the bottom edge.
 *  - amenities_grid / floorplan_reveal fill the frame: they reserve `getSubtitleInset` of bottom
 *    padding when they have narration.
 */
export function getSubtitleLayout(
  width: number,
  height: number,
  sceneType?: SceneType,
  /**
   * `hasCaptions`: a photo scene that shows its own caption bar hides the subtitle (two stacked
   * text bars read as clutter; the cue stays in the SRT). Photo scenes without captions keep it.
   */
  options: { hasCaptions?: boolean } = {},
): SubtitleLayout {
  const unit = getUnit(width, height);
  const orientation = getOrientation(width, height);
  const portrait = orientation === 'portrait';
  const landscape = orientation === 'landscape';
  let bottom = (portrait ? 230 : landscape ? 64 : 70) * unit;
  if (sceneType === 'photo_kenburns') bottom = (portrait ? 390 : landscape ? 216 : 260) * unit;
  return {
    fontSize: (portrait ? 40 : landscape ? 40 : 36) * unit,
    lineHeight: 1.3,
    paddingX: 26 * unit,
    paddingY: 12 * unit,
    radius: 16 * unit,
    bottom,
    maxWidth: portrait ? width - 80 * unit : width * (landscape ? 0.62 : 0.8),
    orientation,
    hidden:
      sceneType === 'price_cta' || (sceneType === 'photo_kenburns' && options.hasCaptions === true),
  };
}

/**
 * Space (px, measured from the bottom edge) that a scene with burned-in subtitles should keep free
 * of its own content: the top edge of a two-line subtitle box plus a small gap. 0 for scenes
 * without narration audio, when subtitles are off, and for scenes that hide the subtitle.
 * Scenes that fill the whole frame (amenities grid, floor plan) add it to their bottom padding so
 * the subtitle never covers their content. It is constant over the scene (no layout jump when
 * cues come and go).
 */
export function getSubtitleInset(
  spec: Pick<VideoSpec, 'audio'>,
  scene: { type: SceneType; narrationAudio?: unknown },
  width: number,
  height: number,
): number {
  if (!subtitlesEnabled(spec) || !scene.narrationAudio) return 0;
  const l = getSubtitleLayout(width, height, scene.type);
  if (l.hidden) return 0;
  const boxHeight = 2 * l.fontSize * l.lineHeight + 2 * l.paddingY;
  return l.bottom + boxHeight + 12 * getUnit(width, height);
}

/** Frames during which the credit line (spec.audio.credits) is on screen, with its scene. */
export interface CreditWindow {
  startFrame: number;
  endFrame: number;
  lines: string[];
}

/**
 * Credits go on the closing scene: the last `price_cta` scene (else the last scene), from its
 * start (after the scene's own entrance, see CREDIT_DELAY_SEC) to its end. Null without credits.
 */
export const CREDIT_DELAY_SEC = 0.8;
export function getCreditWindow(
  spec: Pick<VideoSpec, 'scenes' | 'audio'> & { meta: Pick<VideoSpec['meta'], 'fps'> },
): CreditWindow | null {
  const lines = spec.audio?.credits ?? [];
  if (lines.length === 0) return null;
  const timeline = getSceneTimeline(spec);
  let index = timeline.length - 1;
  for (let i = spec.scenes.length - 1; i >= 0; i--) {
    if (spec.scenes[i]?.type === 'price_cta') {
      index = i;
      break;
    }
  }
  const t = timeline[index];
  if (!t) return null;
  return {
    startFrame: t.startFrame + Math.round(CREDIT_DELAY_SEC * spec.meta.fps),
    endFrame: t.endFrame,
    lines,
  };
}

/** Whether subtitles are burned in: audio.subtitles !== false and at least one cue exists. */
export function subtitlesEnabled(spec: Pick<VideoSpec, 'audio'>): boolean {
  return spec.audio?.subtitles !== false;
}
