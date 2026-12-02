import type { VideoSpec } from '@geovideo/scene-spec';
import type { Asset, QualityId } from './models.js';
import type { UrlSigner } from './signing.js';

/** Specs stored in D1 reference uploaded files as "asset:<id>"; real URLs are made at render time. */
export const ASSET_REF_PREFIX = 'asset:';

export const assetRef = (id: string): string => `${ASSET_REF_PREFIX}${id}`;

export function assetRefId(url: string): string | null {
  return url.startsWith(ASSET_REF_PREFIX) ? url.slice(ASSET_REF_PREFIX.length) : null;
}

/** Ids referenced through "asset:<id>" urls. */
export function collectAssetRefs(spec: Pick<VideoSpec, 'assets'>): string[] {
  return spec.assets.flatMap((a) => {
    const id = assetRefId(a.url);
    return id === null ? [] : [id];
  });
}

/** Lifetime of the signed asset URLs given to render backends: longer than any render may take. */
export const ASSET_URL_TTL_SEC = 6 * 3600;

/**
 * Replaces every "asset:<id>" url by a URL the render backend can fetch (signed API URL or R2 public
 * URL). Ids missing from `assets` are an error the caller reports; they are left untouched here.
 */
export async function resolveAssetUrls(
  spec: VideoSpec,
  assets: ReadonlyMap<string, Asset>,
  signer: UrlSigner,
  ttlSec = ASSET_URL_TTL_SEC,
): Promise<VideoSpec> {
  const resolved = await Promise.all(
    spec.assets.map(async (a) => {
      const id = assetRefId(a.url);
      const asset = id === null ? undefined : assets.get(id);
      if (!asset) return a;
      return { ...a, url: await signer.assetUrl(asset, ttlSec) };
    }),
  );
  return { ...spec, assets: resolved };
}

/** preview720 renders the whole video at 720p (short edge); full keeps the spec's resolution. */
export function applyQuality(spec: VideoSpec, quality: QualityId): VideoSpec {
  return quality === 'preview720' ? { ...spec, meta: { ...spec.meta, resolution: '720p' } } : spec;
}

export const hasNarration = (spec: Pick<VideoSpec, 'scenes'>): boolean =>
  spec.scenes.some((s) => (s.narration ?? '').trim() !== '');
