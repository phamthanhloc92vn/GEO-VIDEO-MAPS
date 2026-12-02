import { staticFile } from 'remotion';
import type { Asset, VideoSpec } from '@geovideo/scene-spec';

/** Maps a path relative to the host's public folder to a servable URL (Remotion: `staticFile`). */
export type StaticFileResolver = (path: string) => string;

const ABSOLUTE_URL = /^(?:https?:|data:|blob:)|^\/\//i;

/** True for http(s), protocol-relative, data: and blob: URLs (used as-is). */
export function isAbsoluteUrl(url: string): boolean {
  return ABSOLUTE_URL.test(url.trim());
}

/** "./sample/a.svg" / "/sample/a.svg" -> "sample/a.svg" (what `staticFile` expects). */
export function normalizeStaticPath(path: string): string {
  return path
    .trim()
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/|\/)+/, '');
}

/**
 * Resolves an asset URL from the spec:
 *  - `http(s):`, `//host`, `data:` and `blob:` URLs are returned unchanged;
 *  - anything else is a path relative to the host's public folder and goes through `staticFile`
 *    (in Remotion Studio/render: `apps/studio/public`). `toStatic` is injectable so the pure logic
 *    can be tested in Node without Remotion's runtime.
 *
 * Failure behaviour: a URL that does not load is NOT hidden. `<Img>` from `remotion` retries and
 * then fails the render with an error naming the URL, so a broken link never ships silently. Only a
 * spec that references an asset id that does not exist is tolerated (see MissingAssetPanel).
 */
export function resolveAssetUrl(url: string, toStatic: StaticFileResolver = staticFile): string {
  if (isAbsoluteUrl(url)) return url.trim();
  return toStatic(normalizeStaticPath(url));
}

/** The asset with this id, or undefined (never throws). */
export function getAsset(
  spec: Pick<VideoSpec, 'assets'>,
  id: string | undefined,
): Asset | undefined {
  if (!id) return undefined;
  return spec.assets.find((a) => a.id === id);
}

/** Resolved URL of an asset id, or undefined when the id is unknown. */
export function getAssetUrl(
  spec: Pick<VideoSpec, 'assets'>,
  id: string | undefined,
  toStatic: StaticFileResolver = staticFile,
): string | undefined {
  const asset = getAsset(spec, id);
  return asset ? resolveAssetUrl(asset.url, toStatic) : undefined;
}
