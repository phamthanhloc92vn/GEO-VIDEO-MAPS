import { AbsoluteFill, spring } from 'remotion';
import { easeOut } from '@geovideo/geo';
import { getCardStartFrames, getGridColumns, getGridRows } from '../amenities-layout.js';
import { darken, withAlpha } from '../color.js';
import { AmenityIcon } from '../icons/index.js';
import { rangeProgress } from '../layout.js';
import { getSubtitleInset } from '../subtitles-layout.js';
import { useTheme } from '../theme.js';
import { useSceneLayout } from '../useSceneLayout.js';
import type { SceneComponent } from './types.js';

/**
 * "Tiện ích": title + grid of white cards, each with a line icon that draws itself and a
 * Vietnamese name. 2-4 columns depending on aspect ratio and item count (getGridColumns); cards
 * enter with a staggered spring (getCardStartFrames). Brand-gradient background.
 */
export const AmenitiesGridScene: SceneComponent<'amenities_grid'> = ({
  scene,
  spec,
  durationInFrames,
}) => {
  const { frame, fps, unit, orientation, width, height } = useSceneLayout();
  const theme = useTheme(spec);
  const subtitleInset = getSubtitleInset(spec, scene, width, height);
  const count = scene.items.length;
  const columns = getGridColumns(count, orientation);
  const rows = getGridRows(count, columns);
  const starts = getCardStartFrames(count, durationInFrames, fps);
  const portrait = orientation === 'portrait';

  const titleIn = easeOut(rangeProgress(frame, 0, Math.round(0.6 * fps)));
  const barIn = easeOut(rangeProgress(frame, Math.round(0.2 * fps), Math.round(0.9 * fps)));
  const dense = rows >= 4 || count > 9;
  const square = orientation === 'square';
  const nameSize = (dense ? 30 : square ? 36 : 42) * unit;
  const iconSize = (dense ? 60 : square ? 76 : 104) * unit;

  return (
    <AbsoluteFill
      style={{
        background: `linear-gradient(155deg, ${theme.primary} 0%, ${darken(theme.primary, 0.62)} 100%)`,
        fontFamily: theme.fontFamily,
        color: '#fff',
        overflow: 'hidden',
      }}
    >
      {/* soft decorations */}
      <div
        style={{
          position: 'absolute',
          right: -220 * unit,
          top: -260 * unit,
          width: 760 * unit,
          height: 760 * unit,
          borderRadius: '50%',
          background: `radial-gradient(circle, ${withAlpha(theme.secondary, 0.34)} 0%, ${withAlpha(theme.secondary, 0)} 68%)`,
        }}
      />
      <div
        style={{
          position: 'absolute',
          left: -180 * unit,
          bottom: -240 * unit,
          width: 620 * unit,
          height: 620 * unit,
          borderRadius: '50%',
          border: `${2 * unit}px solid ${withAlpha('#ffffff', 0.1)}`,
          boxShadow: `0 0 0 ${60 * unit}px ${withAlpha('#ffffff', 0.03)}, 0 0 0 ${120 * unit}px ${withAlpha('#ffffff', 0.02)}`,
        }}
      />
      <div
        style={{
          position: 'absolute',
          inset: 0,
          padding: portrait
            ? `${130 * unit}px ${64 * unit}px ${Math.max(110 * unit, subtitleInset)}px`
            : `${92 * unit}px ${96 * unit}px ${Math.max(84 * unit, subtitleInset)}px`,
          display: 'flex',
          flexDirection: 'column',
          gap: (portrait ? 44 : 40) * unit,
        }}
      >
        <div style={{ opacity: titleIn, transform: `translateY(${(1 - titleIn) * 26 * unit}px)` }}>
          <div
            style={{
              fontSize: (portrait ? 78 : 76) * unit,
              fontWeight: 800,
              lineHeight: 1.15,
              letterSpacing: -0.5 * unit,
            }}
          >
            {scene.title}
          </div>
          <div
            style={{
              marginTop: 18 * unit,
              height: 8 * unit,
              width: 150 * unit * barIn,
              borderRadius: 999,
              background: theme.secondary,
            }}
          />
        </div>
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: 'grid',
            gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
            gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
            gap: (dense ? 22 : 30) * unit,
          }}
        >
          {scene.items.map((item, i) => {
            const start = starts[i] ?? 0;
            const pop = spring({
              frame: frame - start,
              fps,
              config: { damping: 15, stiffness: 120, mass: 0.9 },
            });
            const appear = Math.min(1, Math.max(0, pop * 1.6));
            const draw = easeOut(
              rangeProgress(frame, start + Math.round(0.12 * fps), start + Math.round(0.9 * fps)),
            );
            return (
              <div
                key={i}
                style={{
                  position: 'relative',
                  background: '#fff',
                  borderRadius: 28 * unit,
                  boxShadow: `0 ${14 * unit}px ${38 * unit}px rgba(0,0,0,0.28)`,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: (dense ? 14 : 22) * unit,
                  padding: `${20 * unit}px ${18 * unit}px`,
                  overflow: 'hidden',
                  opacity: appear,
                  transform: `translateY(${(1 - pop) * 60 * unit}px) scale(${0.9 + 0.1 * Math.min(1, pop)})`,
                }}
              >
                <div
                  style={{
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    top: 0,
                    height: 8 * unit,
                    background: theme.secondary,
                  }}
                />
                <div
                  style={{
                    width: iconSize * 1.7,
                    height: iconSize * 1.7,
                    flexShrink: 0,
                    borderRadius: '50%',
                    background: withAlpha(theme.primary, 0.08),
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <AmenityIcon
                    name={item.icon ?? item.name}
                    size={iconSize}
                    color={theme.primary}
                    draw={draw}
                  />
                </div>
                <div
                  style={{
                    color: theme.primary,
                    fontWeight: 700,
                    fontSize: nameSize,
                    lineHeight: 1.25,
                    textAlign: 'center',
                  }}
                >
                  {item.name}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </AbsoluteFill>
  );
};
