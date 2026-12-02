import { useMemo } from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import type { VideoSpec } from '@geovideo/scene-spec';
import { getSubtitleCues } from '@geovideo/voiceover/subtitles';
import { getUnit, rangeProgress } from './layout.js';
import { loadBrandFont } from './theme.js';
import {
  getCreditWindow,
  getCueState,
  getSubtitleLayout,
  subtitlesEnabled,
} from './subtitles-layout.js';

/**
 * Burned-in subtitles for the narrated scenes: bottom centre, at most 2 lines, white Be Vietnam Pro
 * 600 on a semi-transparent dark rounded box. Cues come from the spec (`getSubtitleCues`: split
 * narration text, timed proportionally over the narration clip). Renders nothing when
 * `audio.subtitles === false` or when no scene has narration audio.
 */
export function SubtitleOverlay({ spec }: { spec: VideoSpec }) {
  const frame = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const cues = useMemo(() => getSubtitleCues(spec), [spec]);
  if (!subtitlesEnabled(spec)) return null;
  const state = getCueState(cues, frame, fps);
  if (!state) return null;

  // The scene the cue belongs to decides the layout (e.g. above the photo caption bar).
  const sceneIndex = spec.scenes.findIndex((s) => s.id === state.cue.sceneId);
  const scene = spec.scenes[sceneIndex];
  const hasCaptions =
    scene?.type === 'photo_kenburns' && (scene.captions ?? []).some((c) => c.trim() !== '');
  const layout = getSubtitleLayout(width, height, scene?.type, { hasCaptions });
  if (layout.hidden) return null;
  const unit = getUnit(width, height);
  const fontFamily = loadBrandFont();
  const rise = (1 - state.opacity) * 8 * unit;
  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      <div
        data-subtitle
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: layout.bottom,
          display: 'flex',
          justifyContent: 'center',
          opacity: state.opacity,
          transform: `translateY(${rise}px)`,
        }}
      >
        <div
          style={{
            maxWidth: layout.maxWidth,
            boxSizing: 'border-box',
            padding: `${layout.paddingY}px ${layout.paddingX}px`,
            borderRadius: layout.radius,
            background: 'rgba(8, 16, 28, 0.72)',
            color: '#ffffff',
            fontFamily,
            fontWeight: 600,
            fontSize: layout.fontSize,
            lineHeight: layout.lineHeight,
            textAlign: 'center',
            whiteSpace: 'pre-line',
            textWrap: 'balance',
            textShadow: `0 ${2 * unit}px ${6 * unit}px rgba(0,0,0,0.35)`,
          }}
        >
          {state.cue.text}
        </div>
      </div>
    </AbsoluteFill>
  );
}

/**
 * Small attribution line (e.g. the CC BY 4.0 voice credit) at the bottom centre of the closing
 * scene. Lines come from `spec.audio.credits`. Fades in over 0.4 s.
 */
export function CreditLine({ spec }: { spec: VideoSpec }) {
  const frame = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const window = getCreditWindow(spec);
  if (!window || frame < window.startFrame || frame >= window.endFrame) return null;
  const unit = getUnit(width, height);
  const portrait = width < height;
  const opacity = rangeProgress(
    frame,
    window.startFrame,
    window.startFrame + Math.round(0.4 * fps),
  );
  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      <div
        data-credit
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: (portrait ? 150 : 20) * unit,
          textAlign: 'center',
          color: 'rgba(255,255,255,0.82)',
          fontFamily: loadBrandFont(),
          fontWeight: 500,
          fontSize: (portrait ? 24 : 22) * unit,
          lineHeight: 1.3,
          opacity,
          textShadow: `0 ${1 * unit}px ${4 * unit}px rgba(0,0,0,0.5)`,
        }}
      >
        {window.lines.map((line) => (
          <div key={line}>{line}</div>
        ))}
      </div>
    </AbsoluteFill>
  );
}
