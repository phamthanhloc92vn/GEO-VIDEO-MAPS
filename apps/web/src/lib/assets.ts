import type { VideoSpec } from '@geovideo/scene-spec';
import type { AssetView } from './api.js';

type SpecAsset = VideoSpec['assets'][number];

/** A url the browser can show for a spec asset: uploaded files use the API's signed preview url. */
export function assetDisplayUrl(asset: SpecAsset, uploaded: readonly AssetView[]): string | null {
  const m = /^asset:(.+)$/.exec(asset.url);
  if (m) return uploaded.find((a) => a.id === m[1])?.previewUrl ?? null;
  if (/^(https?:|data:|blob:)/i.test(asset.url)) return asset.url;
  return `${import.meta.env.BASE_URL}${asset.url.replace(/^\.?\//, '')}`;
}

export const IMAGE_KINDS: SpecAsset['kind'][] = ['image', 'logo', 'floorplan'];

export const KIND_LABEL: Record<SpecAsset['kind'], string> = {
  image: 'Ảnh',
  logo: 'Logo',
  floorplan: 'Mặt bằng',
  audio: 'Âm thanh',
  video: 'Video',
};

export const ACCEPT_UPLOAD =
  'image/jpeg,image/png,image/webp,image/svg+xml,image/gif,audio/mpeg,audio/mp4,audio/x-m4a,audio/wav,audio/ogg,audio/aac';

/** Client-side check before sending (the API checks again and has the last word). */
export function checkUploadFile(
  file: { name: string; type: string; size: number },
  maxBytes = 25 * 1024 * 1024,
): string | null {
  if (!/^(image|audio)\//.test(file.type)) {
    return `"${file.name}": chỉ nhận ảnh (JPG, PNG, WebP, SVG) hoặc âm thanh (MP3, M4A, WAV).`;
  }
  if (file.size === 0) return `"${file.name}": file rỗng.`;
  if (file.size > maxBytes)
    return `"${file.name}": lớn hơn ${Math.floor(maxBytes / 1024 / 1024)} MB.`;
  return null;
}

/** Which asset kind to send to the API for an image chosen with the given purpose. */
export function uploadKind(
  file: { type: string },
  want: 'image' | 'logo' | 'floorplan',
): 'image' | 'logo' | 'floorplan' | undefined {
  return file.type.startsWith('image/') ? want : undefined;
}
