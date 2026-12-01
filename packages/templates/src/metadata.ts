import type { Transition, VideoSpec } from '@geovideo/scene-spec';
import { getSceneTimeline, resolveDimensions } from '@geovideo/scene-spec';

export interface SceneTransitionFrames {
  type: Exclude<Transition['type'], 'none'>;
  /** Frames the scene overlaps the END of the previous scene. Always >= 1. */
  durationInFrames: number;
}

export interface SceneFrames {
  sceneId: string;
  index: number;
  /** Absolute start frame on the composition timeline (== getSceneTimeline().startFrame). */
  startFrame: number;
  /** Absolute end frame, exclusive (== getSceneTimeline().endFrame). */
  endFrame: number;
  /** Frames this scene is on screen, including any overlap with its neighbours. */
  durationInFrames: number;
  /** Transition into this scene (null: first scene, hard cut, or rounded to 0 frames). */
  transitionIn: SceneTransitionFrames | null;
}

export interface VideoMetadata {
  durationInFrames: number;
  fps: number;
  width: number;
  height: number;
}

/**
 * Frame rule: everything is derived from `getSceneTimeline`, so the composition lines up with the
 * spec exactly. A scene lasts `endFrame - startFrame` frames, where both ends are round(sec * fps)
 * of the timeline's second positions; its transition overlaps the previous scene by
 * `prev.endFrame - startFrame` frames. The total duration is the last scene's `endFrame`.
 * (TransitionSeries then places scene i at prev.from + prev.duration - overlap == startFrame.)
 * The overlap is clamped to the shorter neighbour (TransitionSeries cannot overlap more than that).
 */
export function getSceneFrames(
  spec: Pick<VideoSpec, 'scenes'> & { meta: Pick<VideoSpec['meta'], 'fps'> },
): SceneFrames[] {
  const timeline = getSceneTimeline(spec);
  const result: SceneFrames[] = [];
  timeline.forEach((t, index) => {
    const scene = spec.scenes[index];
    const prev = result[index - 1];
    const durationInFrames = Math.max(1, t.endFrame - t.startFrame);
    let transitionIn: SceneTransitionFrames | null = null;
    const tr = scene?.transition;
    if (prev && tr && tr.type !== 'none') {
      const overlap = Math.min(
        prev.endFrame - t.startFrame,
        prev.durationInFrames,
        durationInFrames,
      );
      if (overlap >= 1) transitionIn = { type: tr.type, durationInFrames: overlap };
    }
    result.push({
      sceneId: t.sceneId,
      index,
      startFrame: t.startFrame,
      endFrame: t.endFrame,
      durationInFrames,
      transitionIn,
    });
  });
  return result;
}

/** Total frames of the composition = last scene's end frame (>= 1). */
export function getTotalFrames(
  spec: Pick<VideoSpec, 'scenes'> & { meta: Pick<VideoSpec['meta'], 'fps'> },
): number {
  return Math.max(1, getSceneFrames(spec).at(-1)?.endFrame ?? 0);
}

/** Metadata for Remotion `calculateMetadata` and for `<Player>`. */
export function calculateVideoMetadata(spec: VideoSpec): VideoMetadata {
  const { width, height } = resolveDimensions(spec.meta);
  return {
    durationInFrames: getTotalFrames(spec),
    fps: spec.meta.fps,
    width: Math.round(width),
    height: Math.round(height),
  };
}
