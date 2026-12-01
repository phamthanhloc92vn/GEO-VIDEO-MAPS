import type { VideoSpec } from './video-spec.js';

export interface SceneTiming {
  sceneId: string;
  index: number;
  startSec: number;
  endSec: number;
  startFrame: number;
  endFrame: number;
}

type TimelineInput = Pick<VideoSpec, 'scenes'> & { meta: Pick<VideoSpec['meta'], 'fps'> };

/**
 * Timeline rule: scenes play back to back, except that a scene's `transition`
 * overlaps the END of the PREVIOUS scene by `transition.durationSec`
 * (start[i] = end[i-1] - transition.durationSec). The first scene's transition
 * is ignored (nothing to overlap). `type: "none"` is a hard cut: no overlap.
 * Frames are rounded from seconds: round(sec * fps).
 */
export function getSceneTimeline(spec: TimelineInput): SceneTiming[] {
  const { fps } = spec.meta;
  let prevEnd = 0;
  return spec.scenes.map((scene, index) => {
    const t = scene.transition;
    const overlap = index > 0 && t && t.type !== 'none' ? t.durationSec : 0;
    const startSec = prevEnd - overlap;
    const endSec = startSec + scene.durationSec;
    prevEnd = endSec;
    return {
      sceneId: scene.id,
      index,
      startSec,
      endSec,
      startFrame: Math.round(startSec * fps),
      endFrame: Math.round(endSec * fps),
    };
  });
}

/** Sum of scene durations minus transition overlaps (see getSceneTimeline). */
export function getTotalDurationSec(spec: TimelineInput): number {
  return getSceneTimeline(spec).at(-1)?.endSec ?? 0;
}
