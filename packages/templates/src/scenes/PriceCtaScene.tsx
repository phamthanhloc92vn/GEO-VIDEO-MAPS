import type { ReactNode } from 'react';
import { AbsoluteFill, spring } from 'remotion';
import { LogoBadge } from '../AssetImage.js';
import { getAsset } from '../assets.js';
import { darken, withAlpha } from '../color.js';
import { getCtaTiming, getPulse, getPulseRing } from '../cta-timing.js';
import { createQrMatrix, displayUrl, qrToPathD } from '../qr.js';
import { useTheme } from '../theme.js';
import { useSceneLayout } from '../useSceneLayout.js';
import type { SceneComponent } from './types.js';

const QR_QUIET_ZONE = 2; // modules
const QR_DARK = '#0a1b2e';

function QrCode({ url, size }: { url: string; size: number }) {
  const matrix = createQrMatrix(url, 'M');
  const n = matrix.length;
  const total = n + 2 * QR_QUIET_ZONE;
  return (
    <svg
      width={size}
      height={size}
      viewBox={`${-QR_QUIET_ZONE} ${-QR_QUIET_ZONE} ${total} ${total}`}
      shapeRendering="crispEdges"
      style={{ display: 'block' }}
      role="img"
      aria-label={`Mã QR: ${url}`}
    >
      <rect x={-QR_QUIET_ZONE} y={-QR_QUIET_ZONE} width={total} height={total} fill="#ffffff" />
      <path d={qrToPathD(matrix)} fill={QR_DARK} />
    </svg>
  );
}

const PHONE_PATH =
  'M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z';

/**
 * Closing call to action: logo, headline, big price, hotline (phone icon with a pulsing ring), QR
 * code of `qrUrl` (rendered as one SVG path, scannable) and the project address. Blocks enter in
 * sequence; once everything has landed the price card and the hotline pulse (deterministic wave).
 * `priceText` / `hotline` fall back to the values in `spec.project`.
 */
export const PriceCtaScene: SceneComponent<'price_cta'> = ({ scene, spec }) => {
  const { frame, fps, unit, orientation } = useSceneLayout();
  const theme = useTheme(spec);
  const timing = getCtaTiming(fps);
  const portrait = orientation === 'portrait';
  const landscape = orientation === 'landscape';
  const rowLayout = !portrait;
  const price = scene.priceText ?? spec.project.priceText;
  const hotline = scene.hotline ?? spec.project.hotline;
  const address = spec.project.address;
  const hasLogo = getAsset(spec, spec.brand.logoAssetId) !== undefined;

  const pulse = getPulse(frame, timing.pulseStart, fps);
  const ring = getPulseRing(frame, timing.pulseStart, fps);
  const enter = (start: number) =>
    spring({ frame: frame - start, fps, config: { damping: 15, stiffness: 110, mass: 0.9 } });
  const appear = (start: number): { opacity: number; transform: string } => {
    const s = enter(start);
    return {
      opacity: Math.min(1, Math.max(0, s * 1.5)),
      transform: `translateY(${(1 - s) * 44 * unit}px)`,
    };
  };

  const square = orientation === 'square';
  const headlineSize = (landscape ? 70 : portrait ? 76 : 50) * unit;
  const priceSize = (landscape ? 76 : portrait ? 80 : 44) * unit;
  const hotlineSize = (landscape ? 68 : portrait ? 70 : 44) * unit;
  const phoneSize = (square ? 84 : 104) * unit;
  const qrSize = (landscape ? 360 : portrait ? 340 : 240) * unit;
  const align = portrait ? 'center' : 'flex-start';

  const logo = hasLogo ? (
    <LogoBadge spec={spec} unit={unit} height={(portrait ? 86 : 76) * unit} />
  ) : (
    <div
      style={{
        color: '#fff',
        fontWeight: 800,
        fontSize: 40 * unit,
        letterSpacing: 6 * unit,
        textTransform: 'uppercase',
      }}
    >
      {spec.project.name}
    </div>
  );

  const blocks: ReactNode[] = [];
  blocks.push(
    <div key="logo" style={{ alignSelf: align, ...appear(0) }}>
      {logo}
    </div>,
  );
  blocks.push(
    <div
      key="headline"
      style={{
        color: '#fff',
        fontWeight: 800,
        fontSize: headlineSize,
        lineHeight: 1.18,
        letterSpacing: -0.5 * unit,
        textAlign: portrait ? 'center' : 'left',
        ...appear(timing.headline),
      }}
    >
      {scene.headline}
    </div>,
  );
  if (price) {
    blocks.push(
      <div key="price" style={{ alignSelf: align, ...appear(timing.price) }}>
        <div
          style={{
            background: '#fff',
            borderLeft: `${14 * unit}px solid ${theme.secondary}`,
            borderRadius: 26 * unit,
            padding: square
              ? `${16 * unit}px ${34 * unit}px ${18 * unit}px ${30 * unit}px`
              : `${22 * unit}px ${50 * unit}px ${24 * unit}px ${40 * unit}px`,
            boxShadow: `0 ${16 * unit}px ${44 * unit}px rgba(0,0,0,0.35), 0 0 ${(18 + 26 * pulse) * unit}px ${withAlpha(theme.secondary, 0.35 * pulse)}`,
            transform: `scale(${1 + 0.035 * pulse})`,
            transformOrigin: portrait ? 'center' : 'left center',
          }}
        >
          <div
            style={{ color: theme.primary, fontWeight: 800, fontSize: priceSize, lineHeight: 1.15 }}
          >
            {price}
          </div>
        </div>
      </div>,
    );
  }
  if (hotline) {
    blocks.push(
      <div
        key="hotline"
        style={{
          alignSelf: align,
          display: 'flex',
          alignItems: 'center',
          gap: (square ? 28 : 40) * unit,
          ...appear(timing.hotline),
        }}
      >
        <div style={{ position: 'relative', width: phoneSize, height: phoneSize, flexShrink: 0 }}>
          <div
            style={{
              position: 'absolute',
              inset: 0,
              borderRadius: '50%',
              border: `${4 * unit}px solid ${withAlpha(theme.secondary, 0.8 * (1 - ring))}`,
              transform: `scale(${1 + ring * 0.4})`,
              opacity: frame >= timing.pulseStart ? 1 : 0,
            }}
          />
          <div
            style={{
              position: 'absolute',
              inset: 0,
              borderRadius: '50%',
              background: theme.secondary,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              transform: `scale(${1 + 0.06 * pulse})`,
              boxShadow: `0 ${8 * unit}px ${24 * unit}px rgba(0,0,0,0.3)`,
            }}
          >
            <svg width={52 * unit} height={52 * unit} viewBox="0 0 24 24" fill={theme.primary}>
              <path d={PHONE_PATH} />
            </svg>
          </div>
        </div>
        <div>
          <div
            style={{
              color: theme.secondary,
              fontWeight: 700,
              fontSize: 28 * unit,
              letterSpacing: 6 * unit,
            }}
          >
            HOTLINE
          </div>
          <div
            style={{
              color: '#fff',
              fontWeight: 800,
              fontSize: hotlineSize,
              lineHeight: 1.1,
              letterSpacing: 2 * unit,
              whiteSpace: 'nowrap',
            }}
          >
            {hotline}
          </div>
        </div>
      </div>,
    );
  }
  if (address) {
    blocks.push(
      <div
        key="address"
        style={{
          alignSelf: align,
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: portrait ? 'center' : 'flex-start',
          gap: 16 * unit,
          color: withAlpha('#ffffff', 0.88),
          fontWeight: 500,
          fontSize: (portrait ? 32 : square ? 24 : 28) * unit,
          lineHeight: 1.35,
          textAlign: portrait ? 'center' : 'left',
          maxWidth: portrait ? 900 * unit : 980 * unit,
          ...appear(timing.address),
        }}
      >
        <svg
          width={34 * unit}
          height={34 * unit}
          viewBox="0 0 24 24"
          fill="none"
          stroke={theme.secondary}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ flexShrink: 0, marginTop: 3 * unit }}
        >
          <path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z" />
          <circle cx="12" cy="10" r="2.5" />
        </svg>
        <div>{address}</div>
      </div>,
    );
  }

  const qr = scene.qrUrl ? (
    <div
      key="qr"
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 20 * unit,
        flexShrink: 0,
        ...appear(timing.qr),
      }}
    >
      <div
        style={{
          background: '#fff',
          padding: 22 * unit,
          borderRadius: 30 * unit,
          boxShadow: `0 ${18 * unit}px ${50 * unit}px rgba(0,0,0,0.38)`,
          borderBottom: `${10 * unit}px solid ${theme.secondary}`,
        }}
      >
        <QrCode url={scene.qrUrl} size={qrSize} />
      </div>
      <div
        style={{
          color: '#fff',
          fontWeight: 700,
          fontSize: (square ? 27 : 32) * unit,
          textAlign: 'center',
        }}
      >
        Quét mã để xem chi tiết
      </div>
      <div
        style={{
          color: withAlpha('#ffffff', 0.7),
          fontWeight: 500,
          fontSize: 24 * unit,
          textAlign: 'center',
        }}
      >
        {displayUrl(scene.qrUrl)}
      </div>
    </div>
  ) : null;

  return (
    <AbsoluteFill
      style={{
        background: `linear-gradient(150deg, ${theme.primary} 0%, ${darken(theme.primary, 0.66)} 100%)`,
        fontFamily: theme.fontFamily,
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          position: 'absolute',
          right: -260 * unit,
          bottom: -300 * unit,
          width: 900 * unit,
          height: 900 * unit,
          borderRadius: '50%',
          background: `radial-gradient(circle, ${withAlpha(theme.secondary, 0.3)} 0%, ${withAlpha(theme.secondary, 0)} 66%)`,
        }}
      />
      <div
        style={{
          position: 'absolute',
          left: -200 * unit,
          top: -220 * unit,
          width: 640 * unit,
          height: 640 * unit,
          borderRadius: '50%',
          border: `${2 * unit}px solid ${withAlpha('#ffffff', 0.1)}`,
          boxShadow: `0 0 0 ${60 * unit}px ${withAlpha('#ffffff', 0.03)}, 0 0 0 ${120 * unit}px ${withAlpha('#ffffff', 0.02)}`,
        }}
      />
      <AbsoluteFill
        style={{
          padding: portrait
            ? `${120 * unit}px ${64 * unit}px ${100 * unit}px`
            : square
              ? `${70 * unit}px ${64 * unit}px`
              : `${84 * unit}px ${100 * unit}px`,
          display: 'flex',
          flexDirection: rowLayout ? 'row' : 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: (landscape ? 70 : square ? 44 : 64) * unit,
        }}
      >
        <div
          style={{
            flex: rowLayout ? 1 : undefined,
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: portrait ? 'center' : 'flex-start',
            justifyContent: 'center',
            gap: (landscape ? 40 : portrait ? 38 : 28) * unit,
          }}
        >
          {blocks}
        </div>
        {qr}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
