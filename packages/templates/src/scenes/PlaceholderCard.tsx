import type { ReactNode } from 'react';
import { AbsoluteFill, interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import type { SceneType, VideoSpec } from '@geovideo/scene-spec';
import { useTheme } from '../theme.js';

export interface PlaceholderCardProps {
  spec: VideoSpec;
  sceneType: SceneType;
  title: string;
  lines?: string[];
  /** Small colored boxes standing in for images (never fetched). */
  boxes?: string[];
  children?: ReactNode;
}

/** Branded title card used by scene types that do not have their real template yet. */
export function PlaceholderCard({
  spec,
  sceneType,
  title,
  lines = [],
  boxes = [],
  children,
}: PlaceholderCardProps) {
  const frame = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const theme = useTheme(spec);
  const unit = Math.min(width, height) / 1080;
  const enter = interpolate(frame, [0, Math.round(0.5 * fps)], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <AbsoluteFill
      style={{
        background: `linear-gradient(135deg, ${theme.primary} 0%, #05182b 100%)`,
        color: '#fff',
        fontFamily: theme.fontFamily,
        padding: 90 * unit,
        justifyContent: 'center',
        gap: 28 * unit,
        opacity: enter,
        transform: `translateY(${(1 - enter) * 30 * unit}px)`,
      }}
    >
      <div
        style={{
          alignSelf: 'flex-start',
          background: theme.secondary,
          color: theme.primary,
          fontWeight: 700,
          fontSize: 28 * unit,
          letterSpacing: 2 * unit,
          textTransform: 'uppercase',
          padding: `${8 * unit}px ${22 * unit}px`,
          borderRadius: 999,
        }}
      >
        {sceneType}
      </div>
      <div style={{ fontWeight: 800, fontSize: 76 * unit, lineHeight: 1.15 }}>{title}</div>
      {lines.map((line, i) => (
        <div
          key={i}
          style={{ fontSize: 40 * unit, fontWeight: 400, opacity: 0.92, lineHeight: 1.3 }}
        >
          {line}
        </div>
      ))}
      {boxes.length > 0 ? (
        <div style={{ display: 'flex', gap: 24 * unit, flexWrap: 'wrap', marginTop: 12 * unit }}>
          {boxes.map((label, i) => (
            <div
              key={i}
              style={{
                width: 360 * unit,
                height: 200 * unit,
                borderRadius: 20 * unit,
                background: i % 2 === 0 ? theme.secondary : '#1d6fb3',
                color: i % 2 === 0 ? theme.primary : '#fff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                textAlign: 'center',
                padding: 16 * unit,
                fontSize: 28 * unit,
                fontWeight: 600,
              }}
            >
              {label}
            </div>
          ))}
        </div>
      ) : null}
      {children}
    </AbsoluteFill>
  );
}
