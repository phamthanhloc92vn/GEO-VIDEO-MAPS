import type { CSSProperties } from 'react';
import { AbsoluteFill, spring } from 'remotion';
import { easeOut } from '@geovideo/geo';
import { darken, withAlpha } from '../color.js';
import { getPulseRing } from '../cta-timing.js';
import { rangeProgress } from '../layout.js';
import {
  formatMilestoneDate,
  getDoneFraction,
  getLineProgress,
  getMilestoneFractions,
  getNextMilestoneIndex,
  getNodeRevealFrame,
  sortMilestones,
} from '../timeline-layout.js';
import { useTheme } from '../theme.js';
import { useSceneLayout } from '../useSceneLayout.js';
import type { SceneComponent } from './types.js';

const NODE = 76; // node diameter (design px)

/**
 * "Tiến độ": milestones on a timeline - horizontal in landscape/square, vertical in portrait.
 * The line draws progressively (amber and solid up to the last completed milestone, dashed white
 * beyond it); each node pops when the line reaches it. Done = filled amber circle with a check and
 * a "Hoàn thành" tag; not done = outlined circle with a "Dự kiến" tag (the next one pulses).
 * Dates are shown as "T3/2025" (see formatMilestoneDate).
 */
export const ProgressTimelineScene: SceneComponent<'progress_timeline'> = ({
  scene,
  spec,
  durationInFrames,
}) => {
  const { frame, fps, unit, orientation, width } = useSceneLayout();
  const theme = useTheme(spec);
  const vertical = orientation === 'portrait';
  const milestones = sortMilestones(scene.milestones);
  const n = milestones.length;
  const fractions = getMilestoneFractions(n);
  const first = fractions[0] ?? 0;
  const last = fractions[n - 1] ?? 0;
  const span = last - first;
  const progress = getLineProgress(frame, durationInFrames, fps);
  const doneFraction = getDoneFraction(milestones);
  const nextIndex = getNextMilestoneIndex(milestones);
  const titleIn = easeOut(rangeProgress(frame, 0, Math.round(0.6 * fps)));

  const labelSize = (vertical ? 48 : n > 5 ? 30 : n > 3 ? 36 : 44) * unit;
  const slotPx = (width - 2 * 96 * unit) / Math.max(1, n);
  const dateSize = vertical ? 60 * unit : Math.min((n > 5 ? 46 : 66) * unit, 0.17 * slotPx);
  const lineThickness = 10 * unit;

  // line segments in track fractions (0..1 between first and last node)
  const solidEnd = Math.min(progress, doneFraction);
  const dashedEnd = progress;
  const seg = (a: number, b: number): CSSProperties => {
    const start = (first + a * span) * 100;
    const length = Math.max(0, b - a) * span * 100;
    return vertical
      ? {
          position: 'absolute',
          left: (NODE / 2) * unit - lineThickness / 2,
          top: `${start}%`,
          height: `${length}%`,
          width: lineThickness,
        }
      : {
          position: 'absolute',
          top: (80 + 30 + NODE / 2) * unit - lineThickness / 2,
          left: `${start}%`,
          width: `${length}%`,
          height: lineThickness,
        };
  };

  const nodes = milestones.map((m, i) => {
    const reveal = getNodeRevealFrame(i, n, durationInFrames, fps);
    const pop = spring({
      frame: frame - reveal,
      fps,
      config: { damping: 12, stiffness: 150, mass: 0.7 },
    });
    const textIn = easeOut(rangeProgress(frame, reveal, reveal + Math.round(0.5 * fps)));
    const ring =
      i === nextIndex && frame > reveal + 0.5 * fps
        ? getPulseRing(frame, reveal + Math.round(0.5 * fps), fps)
        : -1;
    const done = m.done;
    const circle = (
      <div style={{ position: 'relative', width: NODE * unit, height: NODE * unit, flexShrink: 0 }}>
        {ring >= 0 ? (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              borderRadius: '50%',
              border: `${3 * unit}px solid ${withAlpha('#ffffff', 0.7 * (1 - ring))}`,
              transform: `scale(${1 + ring * 0.9})`,
            }}
          />
        ) : null}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            borderRadius: '50%',
            transform: `scale(${Math.max(0, pop)})`,
            background: done ? theme.secondary : darken(theme.primary, 0.55),
            border: done
              ? `${4 * unit}px solid #fff`
              : `${5 * unit}px solid ${withAlpha('#ffffff', 0.85)}`,
            boxShadow: done ? `0 0 ${28 * unit}px ${withAlpha(theme.secondary, 0.55)}` : 'none',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {done ? (
            <svg
              width={34 * unit}
              height={34 * unit}
              viewBox="0 0 24 24"
              fill="none"
              stroke={theme.primary}
              strokeWidth="3.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M5 12.5l4.5 4.5L19 7" />
            </svg>
          ) : (
            <div
              style={{
                width: 14 * unit,
                height: 14 * unit,
                borderRadius: '50%',
                background: withAlpha('#ffffff', 0.75),
              }}
            />
          )}
        </div>
      </div>
    );
    const date = (
      <div
        style={{
          color: theme.secondary,
          fontWeight: 800,
          fontSize: dateSize,
          lineHeight: 1.1,
          opacity: textIn,
          transform: `translateY(${(1 - textIn) * 14 * unit}px)`,
        }}
      >
        {formatMilestoneDate(m.date)}
      </div>
    );
    const body = (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: vertical ? 'flex-start' : 'center',
          gap: 14 * unit,
          opacity: textIn,
          transform: `translateY(${(1 - textIn) * 14 * unit}px)`,
        }}
      >
        <div
          style={{
            color: '#fff',
            fontWeight: 700,
            fontSize: labelSize,
            lineHeight: 1.25,
            textAlign: vertical ? 'left' : 'center',
          }}
        >
          {m.label}
        </div>
        <div
          style={{
            fontWeight: 700,
            fontSize: 27 * unit,
            letterSpacing: 1.5 * unit,
            padding: `${6 * unit}px ${20 * unit}px`,
            borderRadius: 999,
            background: done ? theme.secondary : 'transparent',
            color: done ? theme.primary : withAlpha('#ffffff', 0.85),
            border: done ? 'none' : `${2.5 * unit}px solid ${withAlpha('#ffffff', 0.6)}`,
          }}
        >
          {done ? 'Hoàn thành' : 'Dự kiến'}
        </div>
      </div>
    );

    if (vertical) {
      return (
        <div
          key={i}
          style={{
            position: 'absolute',
            top: `${(fractions[i] ?? 0) * 100}%`,
            left: 0,
            right: 0,
            transform: 'translateY(-50%)',
            display: 'flex',
            alignItems: 'center',
            gap: 44 * unit,
          }}
        >
          {circle}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 * unit }}>
            {date}
            {body}
          </div>
        </div>
      );
    }
    const slotPercent = 100 / n;
    return (
      <div
        key={i}
        style={{
          position: 'absolute',
          top: 0,
          left: `${(fractions[i] ?? 0) * 100}%`,
          width: `${slotPercent}%`,
          transform: 'translateX(-50%)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          padding: `0 ${14 * unit}px`,
          boxSizing: 'border-box',
        }}
      >
        <div style={{ height: 80 * unit, display: 'flex', alignItems: 'flex-end' }}>{date}</div>
        <div style={{ height: 30 * unit }} />
        {circle}
        <div style={{ height: 34 * unit }} />
        {body}
      </div>
    );
  });

  return (
    <AbsoluteFill
      style={{
        background: `linear-gradient(160deg, ${theme.primary} 0%, ${darken(theme.primary, 0.62)} 100%)`,
        fontFamily: theme.fontFamily,
        color: '#fff',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          position: 'absolute',
          left: -240 * unit,
          top: -260 * unit,
          width: 760 * unit,
          height: 760 * unit,
          borderRadius: '50%',
          background: `radial-gradient(circle, ${withAlpha(theme.secondary, 0.26)} 0%, ${withAlpha(theme.secondary, 0)} 68%)`,
        }}
      />
      <div
        style={{
          position: 'absolute',
          inset: 0,
          padding: vertical
            ? `${130 * unit}px ${70 * unit}px ${110 * unit}px`
            : `${92 * unit}px ${96 * unit}px ${96 * unit}px`,
          display: 'flex',
          flexDirection: 'column',
          gap: (vertical ? 60 : 40) * unit,
        }}
      >
        <div style={{ opacity: titleIn, transform: `translateY(${(1 - titleIn) * 26 * unit}px)` }}>
          <div
            style={{
              fontSize: 76 * unit,
              fontWeight: 800,
              lineHeight: 1.15,
              letterSpacing: -0.5 * unit,
            }}
          >
            Tiến độ dự án
          </div>
          <div style={{ marginTop: 12 * unit, fontSize: 34 * unit, fontWeight: 500, opacity: 0.8 }}>
            {spec.project.name}
          </div>
          <div
            style={{
              marginTop: 20 * unit,
              height: 8 * unit,
              width: 150 * unit * titleIn,
              borderRadius: 999,
              background: theme.secondary,
            }}
          />
        </div>
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: 'flex',
            alignItems: vertical ? 'stretch' : 'center',
          }}
        >
          <div
            style={{
              position: 'relative',
              width: '100%',
              height: vertical ? '100%' : 'auto',
              minHeight: vertical ? 0 : 520 * unit,
            }}
          >
            {/* faint full-length rail */}
            {n > 1 ? (
              <div
                style={{ ...seg(0, 1), background: withAlpha('#ffffff', 0.1), borderRadius: 999 }}
              />
            ) : null}
            {/* completed part: solid amber */}
            <div
              style={{
                ...seg(0, solidEnd),
                background: theme.secondary,
                borderRadius: 999,
                boxShadow: `0 0 ${18 * unit}px ${withAlpha(theme.secondary, 0.5)}`,
              }}
            />
            {/* upcoming part: dashed white */}
            <div
              style={{
                ...seg(doneFraction, dashedEnd),
                backgroundImage: `repeating-linear-gradient(${vertical ? 180 : 90}deg, ${withAlpha('#ffffff', 0.8)} 0 ${16 * unit}px, transparent ${16 * unit}px ${30 * unit}px)`,
              }}
            />
            {nodes}
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
};
