import type { CSSProperties } from 'react';
import { Img } from 'remotion';
import type { VideoSpec } from '@geovideo/scene-spec';
import { getAsset, resolveAssetUrl } from './assets.js';
import { withAlpha } from './color.js';
import { useTheme } from './theme.js';

/**
 * Graceful stand-in for an asset id that the spec references but does not define: a branded,
 * clearly labelled panel (so the scene still renders and the gap is obvious in the preview).
 */
export function MissingAssetPanel({
  spec,
  assetId,
  unit,
  style,
}: {
  spec: VideoSpec;
  assetId: string;
  unit: number;
  style?: CSSProperties;
}) {
  const theme = useTheme(spec);
  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 14 * unit,
        backgroundColor: '#e6ecf2',
        backgroundImage: `repeating-linear-gradient(135deg, ${withAlpha(theme.primary, 0.1)} 0 ${24 * unit}px, ${withAlpha(theme.primary, 0.18)} ${24 * unit}px ${48 * unit}px)`,
        color: theme.primary,
        fontFamily: theme.fontFamily,
        textAlign: 'center',
        padding: 24 * unit,
        boxSizing: 'border-box',
        ...style,
      }}
    >
      <svg
        width={72 * unit}
        height={72 * unit}
        viewBox="0 0 24 24"
        fill="none"
        stroke={theme.primary}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <circle cx="9" cy="10" r="1.8" />
        <path d="M21 16l-5-5-8 9" />
      </svg>
      <div style={{ fontSize: 30 * unit, fontWeight: 700 }}>Thiếu tài nguyên</div>
      <div style={{ fontSize: 24 * unit, fontWeight: 400, opacity: 0.8 }}>{assetId}</div>
    </div>
  );
}

export interface AssetImageProps {
  spec: VideoSpec;
  assetId: string;
  unit: number;
  /** CSS object-fit: `cover` fills the box (crops), `contain` shows the whole image. */
  fit?: 'cover' | 'contain';
  style?: CSSProperties;
}

/**
 * Image of a spec asset, filling its parent. Unknown asset id -> MissingAssetPanel (no crash).
 * A known asset whose URL fails to load is NOT swallowed: Remotion's `<Img>` delays the frame,
 * retries, and then fails the render with the URL in the error message.
 */
export function AssetImage({ spec, assetId, unit, fit = 'cover', style }: AssetImageProps) {
  const asset = getAsset(spec, assetId);
  if (!asset)
    return (
      <MissingAssetPanel spec={spec} assetId={assetId} unit={unit} {...(style ? { style } : {})} />
    );
  return (
    <Img
      src={resolveAssetUrl(asset.url)}
      alt={asset.alt ?? ''}
      style={{ width: '100%', height: '100%', objectFit: fit, display: 'block', ...style }}
    />
  );
}

/**
 * Brand logo watermark: the logo on a white rounded chip (readable on map, photo and gradient
 * backgrounds). Renders nothing when the brand has no logo or its asset is unknown.
 */
export function LogoBadge({
  spec,
  unit,
  height,
  opacity = 1,
  style,
}: {
  spec: VideoSpec;
  unit: number;
  /** Logo height in px. */
  height: number;
  opacity?: number;
  style?: CSSProperties;
}) {
  const asset = getAsset(spec, spec.brand.logoAssetId);
  if (!asset || opacity <= 0) return null;
  return (
    <div
      style={{
        background: 'rgba(255,255,255,0.94)',
        borderRadius: 18 * unit,
        padding: `${10 * unit}px ${18 * unit}px`,
        boxShadow: '0 6px 22px rgba(0,0,0,0.28)',
        opacity,
        display: 'flex',
        alignItems: 'center',
        ...style,
      }}
    >
      <Img
        src={resolveAssetUrl(asset.url)}
        alt={asset.alt ?? spec.project.name}
        style={{ height, width: 'auto', display: 'block' }}
      />
    </div>
  );
}
