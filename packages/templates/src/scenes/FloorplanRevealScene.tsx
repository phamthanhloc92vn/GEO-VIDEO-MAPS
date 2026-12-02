import { AbsoluteFill, spring } from 'remotion';
import { easeOut } from '@geovideo/geo';
import { AssetImage } from '../AssetImage.js';
import { withAlpha } from '../color.js';
import { getFloorplanScale, getFloorplanTiming, getWipeProgress } from '../floorplan-timing.js';
import { rangeProgress } from '../layout.js';
import { getSubtitleInset } from '../subtitles-layout.js';
import { useTheme } from '../theme.js';
import { useSceneLayout } from '../useSceneLayout.js';
import type { SceneComponent } from './types.js';

/**
 * "Mặt bằng": the floorplan (contain-fit, never cropped) sits on a white card over a light
 * paper/blueprint background and is revealed by a left-to-right wipe with a thin amber scan line
 * and a slight scale-up; the title slides in and the area badge pops (spring) as the wipe ends.
 * Landscape: text column left, plan right. Portrait/square: title on top, plan, badge below.
 */
export const FloorplanRevealScene: SceneComponent<'floorplan_reveal'> = ({
  scene,
  spec,
  durationInFrames,
}) => {
  const { frame, fps, unit, orientation, width, height } = useSceneLayout();
  const theme = useTheme(spec);
  const subtitleInset = getSubtitleInset(spec, scene, width, height);
  const timing = getFloorplanTiming(durationInFrames, fps);
  const landscape = orientation === 'landscape';

  const cardIn = easeOut(rangeProgress(frame, timing.cardStart, timing.cardEnd));
  const titleIn = easeOut(rangeProgress(frame, timing.titleStart, timing.titleEnd));
  const wipe = getWipeProgress(frame, timing);
  const scale = getFloorplanScale(frame, timing);
  const badge = spring({
    frame: frame - timing.badgeStart,
    fps,
    config: { damping: 11, stiffness: 140, mass: 0.8 },
  });
  const grid = 44 * unit;

  const header = (
    <div style={{ opacity: titleIn, transform: `translateY(${(1 - titleIn) * 30 * unit}px)` }}>
      <div
        style={{
          display: 'inline-block',
          background: theme.primary,
          color: '#fff',
          fontWeight: 700,
          fontSize: 26 * unit,
          letterSpacing: 4 * unit,
          padding: `${8 * unit}px ${22 * unit}px`,
          borderRadius: 999,
        }}
      >
        MẶT BẰNG
      </div>
      <div
        style={{
          marginTop: 22 * unit,
          color: theme.primary,
          fontWeight: 800,
          fontSize: (landscape ? 82 : 78) * unit,
          lineHeight: 1.12,
          letterSpacing: -0.5 * unit,
        }}
      >
        {scene.title ?? 'Mặt bằng căn hộ'}
      </div>
      <div
        style={{
          marginTop: 22 * unit,
          height: 8 * unit,
          width: 150 * unit * titleIn,
          borderRadius: 999,
          background: theme.secondary,
        }}
      />
      <div style={{ marginTop: 22 * unit, color: '#5b6b7b', fontWeight: 500, fontSize: 32 * unit }}>
        {spec.project.name}
      </div>
    </div>
  );

  const badgeNode = scene.areaText ? (
    <div
      style={{
        alignSelf: landscape ? 'flex-start' : 'center',
        transform: `scale(${Math.max(0, badge)})`,
        transformOrigin: landscape ? 'left center' : 'center',
        background: theme.secondary,
        color: theme.primary,
        borderRadius: 30 * unit,
        padding: `${16 * unit}px ${44 * unit}px ${18 * unit}px`,
        boxShadow: `0 ${12 * unit}px ${32 * unit}px ${withAlpha(theme.secondary, 0.5)}`,
        textAlign: 'center',
      }}
    >
      <div style={{ fontWeight: 700, fontSize: 24 * unit, letterSpacing: 4 * unit }}>DIỆN TÍCH</div>
      <div style={{ fontWeight: 800, fontSize: 92 * unit, lineHeight: 1.1 }}>{scene.areaText}</div>
    </div>
  ) : null;

  const plan = (
    <div
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        position: 'relative',
        background: '#fdfcf8',
        borderRadius: 28 * unit,
        border: `${2 * unit}px solid ${withAlpha(theme.primary, 0.14)}`,
        boxShadow: `0 ${24 * unit}px ${60 * unit}px ${withAlpha(theme.primary, 0.22)}`,
        padding: 22 * unit,
        opacity: cardIn,
        transform: `translateY(${(1 - cardIn) * 40 * unit}px)`,
      }}
    >
      <div style={{ position: 'relative', width: '100%', height: '100%' }}>
        <div
          style={{
            position: 'absolute',
            inset: 0,
            clipPath: `inset(0 ${(1 - wipe) * 100}% 0 0)`,
            transform: `scale(${scale})`,
            transformOrigin: '50% 50%',
          }}
        >
          <AssetImage spec={spec} assetId={scene.assetId} unit={unit} fit="contain" />
        </div>
        {wipe > 0 && wipe < 1 ? (
          <div
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: `${wipe * 100}%`,
              width: 5 * unit,
              marginLeft: -2.5 * unit,
              borderRadius: 4 * unit,
              background: theme.secondary,
              boxShadow: `0 0 ${24 * unit}px ${8 * unit}px ${withAlpha(theme.secondary, 0.55)}`,
            }}
          />
        ) : null}
      </div>
    </div>
  );

  return (
    <AbsoluteFill
      style={{
        backgroundColor: '#f4f0e6',
        backgroundImage: `linear-gradient(${withAlpha(theme.primary, 0.07)} ${2 * unit}px, transparent ${2 * unit}px), linear-gradient(90deg, ${withAlpha(theme.primary, 0.07)} ${2 * unit}px, transparent ${2 * unit}px)`,
        backgroundSize: `${grid}px ${grid}px`,
        fontFamily: theme.fontFamily,
      }}
    >
      <AbsoluteFill
        style={{
          background:
            'radial-gradient(ellipse at 50% 45%, rgba(255,255,255,0) 40%, rgba(120,100,60,0.14) 100%)',
        }}
      />
      <AbsoluteFill
        style={{
          padding: landscape
            ? `${118 * unit}px ${90 * unit}px ${Math.max(80 * unit, subtitleInset)}px`
            : `${120 * unit}px ${60 * unit}px ${Math.max(100 * unit, subtitleInset)}px`,
          display: 'flex',
          flexDirection: landscape ? 'row' : 'column',
          gap: (landscape ? 70 : 44) * unit,
          alignItems: 'stretch',
        }}
      >
        {landscape ? (
          <>
            <div
              style={{
                width: 620 * unit,
                flexShrink: 0,
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                gap: 46 * unit,
              }}
            >
              {header}
              {badgeNode}
            </div>
            {plan}
          </>
        ) : (
          <>
            {header}
            {plan}
            {badgeNode}
          </>
        )}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
