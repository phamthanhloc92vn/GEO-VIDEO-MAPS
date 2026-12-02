import { AbsoluteFill } from 'remotion';
import { AssetImage } from '../AssetImage.js';
import { withAlpha } from '../color.js';
import {
  getActiveSlotIndex,
  getCaptionState,
  getKenBurnsSlots,
  getKenBurnsTransform,
  getSlotOpacity,
  getSlotProgress,
  isSlotVisible,
} from '../kenburns.js';
import { useTheme } from '../theme.js';
import { useSceneLayout } from '../useSceneLayout.js';
import type { SceneComponent } from './types.js';

/**
 * Photo sequence: each image cross-fades over the previous one and drifts with a slow zoom + pan
 * (direction alternates per image, see getKenBurnsTransform). Images are cover-fitted whatever
 * their aspect ratio; a lower-third caption slides in per image. Deterministic per frame.
 */
export const PhotoKenBurnsScene: SceneComponent<'photo_kenburns'> = ({
  scene,
  spec,
  durationInFrames,
}) => {
  const { frame, fps, unit, orientation } = useSceneLayout();
  const theme = useTheme(spec);
  const slots = getKenBurnsSlots(scene.assetIds.length, durationInFrames, Math.round(0.9 * fps));
  const portrait = orientation === 'portrait';
  const activeIndex = getActiveSlotIndex(slots, frame);

  return (
    <AbsoluteFill style={{ backgroundColor: '#0b1622', overflow: 'hidden' }}>
      {scene.assetIds.map((assetId, i) => {
        const slot = slots[i];
        if (!slot || !isSlotVisible(slots, i, frame)) return null;
        const t = getKenBurnsTransform(i, getSlotProgress(slot, frame));
        return (
          <AbsoluteFill
            key={`${assetId}-${i}`}
            style={{ opacity: getSlotOpacity(slot, frame), overflow: 'hidden' }}
          >
            <AbsoluteFill
              style={{
                transform: `translate(${t.translateX}%, ${t.translateY}%) scale(${t.scale})`,
                transformOrigin: '50% 50%',
              }}
            >
              <AssetImage spec={spec} assetId={assetId} unit={unit} fit="cover" />
            </AbsoluteFill>
          </AbsoluteFill>
        );
      })}

      {/* legibility gradient behind the captions */}
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          height: '42%',
          background: 'linear-gradient(to top, rgba(5,20,36,0.72) 0%, rgba(5,20,36,0) 100%)',
        }}
      />

      {scene.assetIds.map((assetId, i) => {
        const caption = scene.captions?.[i];
        if (!caption) return null;
        const state = getCaptionState(slots, i, frame, fps);
        if (state.opacity <= 0.001) return null;
        return (
          <div
            key={`cap-${assetId}-${i}`}
            style={{
              position: 'absolute',
              left: (portrait ? 56 : 90) * unit,
              right: (portrait ? 56 : 0) * unit,
              bottom: (portrait ? 190 : 96) * unit,
              maxWidth: portrait ? undefined : 1500 * unit,
              opacity: state.opacity,
              transform: `translateX(${-state.slide * 90 * unit}px)`,
              display: 'flex',
              alignItems: 'stretch',
            }}
          >
            <div
              style={{
                width: 10 * unit,
                borderRadius: 6 * unit,
                background: theme.secondary,
                flexShrink: 0,
              }}
            />
            <div
              style={{
                background: withAlpha(theme.primary, 0.9),
                color: '#fff',
                fontFamily: theme.fontFamily,
                fontWeight: 700,
                fontSize: (portrait ? 50 : 52) * unit,
                lineHeight: 1.3,
                padding: `${18 * unit}px ${34 * unit}px`,
                borderRadius: `0 ${16 * unit}px ${16 * unit}px 0`,
                boxShadow: `0 ${10 * unit}px ${30 * unit}px rgba(0,0,0,0.35)`,
              }}
            >
              {caption}
            </div>
          </div>
        );
      })}

      {/* progress dots */}
      {scene.assetIds.length > 1 ? (
        <div
          style={{
            position: 'absolute',
            left: (portrait ? 56 : 90) * unit,
            bottom: (portrait ? 130 : 48) * unit,
            display: 'flex',
            gap: 10 * unit,
          }}
        >
          {slots.map((_, i) => {
            const active = i === activeIndex;
            return (
              <div
                key={i}
                style={{
                  height: 8 * unit,
                  width: (active ? 44 : 14) * unit,
                  borderRadius: 999,
                  background: active ? theme.secondary : 'rgba(255,255,255,0.55)',
                }}
              />
            );
          })}
        </div>
      ) : null}
    </AbsoluteFill>
  );
};
