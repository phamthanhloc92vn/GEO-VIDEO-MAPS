import type { VideoSpec } from '@geovideo/scene-spec';
import type { AssetView } from './api.js';

/**
 * The spec handed to the in-browser player. Differences from the stored spec:
 *  - `asset:<id>` urls (uploaded files) become the API's signed preview urls;
 *  - resolution 720p (smaller canvas, smoother preview; layouts scale with the canvas);
 *  - generated narration audio is dropped (the preview is silent except for the music).
 */
export function toPreviewSpec(spec: VideoSpec, assets: readonly AssetView[]): VideoSpec {
  const signed = new Map(assets.map((a) => [a.id, a.previewUrl]));
  return {
    ...spec,
    meta: { ...spec.meta, resolution: '720p' },
    assets: spec.assets.map((a) => {
      const m = /^asset:(.+)$/.exec(a.url);
      if (!m) return a;
      const url = signed.get(m[1] ?? '');
      // not uploaded (yet): a transparent pixel keeps the preview alive instead of a broken image
      return { ...a, url: url ?? TRANSPARENT_PIXEL };
    }),
    scenes: spec.scenes.map((s) => {
      if (!s.narrationAudio) return s;
      const copy = { ...s };
      delete copy.narrationAudio;
      return copy;
    }),
  };
}

export const TRANSPARENT_PIXEL =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

/** A short signature that changes when the player needs a fresh key (structure of what it shows). */
export function previewSignature(spec: VideoSpec): string {
  return `${spec.meta.aspectRatio}|${spec.meta.fps}|${spec.scenes.length}`;
}
