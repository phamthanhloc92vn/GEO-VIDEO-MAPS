import type { VideoSpec } from '@geovideo/scene-spec';
import { rangeProgress } from './layout.js';
import { getSceneFrames } from './metadata.js';

type WatermarkSpec = Pick<VideoSpec, 'scenes'> & { meta: Pick<VideoSpec['meta'], 'fps'> };

/**
 * Opacity (0..1) of the brand-logo watermark at an absolute frame:
 *  - hidden during the globe intro; fades in over 0.6 s from the start of the scene that follows
 *    it (immediately at frame 0 when the video does not open with a `globe_zoom_in`);
 *  - fades out when a `price_cta` scene comes in (over its transition overlap, or 0.4 s for a
 *    hard cut), because the CTA scene draws the logo itself.
 */
export function getWatermarkOpacity(spec: WatermarkSpec, frame: number): number {
  const fps = spec.meta.fps;
  const frames = getSceneFrames(spec);
  const first = spec.scenes[0];
  const introEnd = first?.type === 'globe_zoom_in' ? (frames[1]?.startFrame ?? Infinity) : 0;
  let opacity =
    introEnd === 0
      ? 1
      : introEnd === Infinity
        ? 0
        : rangeProgress(frame, introEnd, introEnd + Math.round(0.6 * fps));
  spec.scenes.forEach((scene, i) => {
    const f = frames[i];
    if (scene.type !== 'price_cta' || !f) return;
    const length = f.transitionIn?.durationInFrames ?? Math.round(0.4 * fps);
    opacity *= 1 - rangeProgress(frame, f.startFrame, f.startFrame + length);
  });
  return opacity;
}
