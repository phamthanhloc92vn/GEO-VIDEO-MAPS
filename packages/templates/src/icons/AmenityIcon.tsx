import { resolveIconName } from './names.js';
import { ICON_PATHS } from './paths.js';

export interface AmenityIconProps {
  /** Icon name from the spec (see resolveIconName); unknown names render a generic star. */
  name: string | undefined;
  size: number;
  color: string;
  /** Stroke width in 24-grid units. */
  strokeWidth?: number;
  /** 0..1 line-draw progress (1 = complete). */
  draw?: number;
}

/** Inline-SVG line icon; `draw` animates the strokes being drawn (deterministic per frame). */
export function AmenityIcon({ name, size, color, strokeWidth = 1.7, draw = 1 }: AmenityIconProps) {
  const paths: readonly string[] = ICON_PATHS[resolveIconName(name)];
  const done = draw >= 1;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ display: 'block', overflow: 'visible' }}
    >
      {paths.map((d, i) => (
        <path
          key={i}
          d={d}
          pathLength={1}
          {...(done ? {} : { strokeDasharray: 1, strokeDashoffset: 1 - draw })}
        />
      ))}
    </svg>
  );
}
