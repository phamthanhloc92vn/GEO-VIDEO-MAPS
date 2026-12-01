import { defaultGlobeZoomKeyframes, sampleCamera } from '@geovideo/geo';
import type { CameraState } from '@geovideo/geo';
import type { SceneOf } from '@geovideo/scene-spec';

/** Share of the scene (at the end) during which the pin + label are shown. */
export const PIN_VISIBLE_FRACTION = 0.25;

/**
 * Normalized scene progress for a frame: the LAST frame (durationInFrames - 1) is exactly 1, so the
 * final rendered frame shows the final camera keyframe. Clamped to [0, 1].
 */
export function getSceneProgress(frame: number, durationInFrames: number): number {
  if (durationInFrames <= 1) return 1;
  return Math.max(0, Math.min(1, frame / (durationInFrames - 1)));
}

/**
 * Camera for one frame of a `globe_zoom_in` scene. `viewportWidth` MUST be the real composition
 * width in CSS pixels (it drives the flyTo path shape).
 */
export function getGlobeCamera(
  scene: SceneOf<'globe_zoom_in'>,
  frame: number,
  durationInFrames: number,
  viewportWidth: number,
): CameraState {
  const keyframes = scene.camera ?? defaultGlobeZoomKeyframes(scene.target);
  return sampleCamera(keyframes, getSceneProgress(frame, durationInFrames), { viewportWidth });
}

/** First frame (scene-local) at which the pin appears. */
export function getPinStartFrame(durationInFrames: number): number {
  return Math.round(durationInFrames * (1 - PIN_VISIBLE_FRACTION));
}
