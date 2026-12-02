import type { ReactNode } from 'react';
import type { Destination } from '@geovideo/scene-spec';

export type PoiCategory = Destination['category'];

/**
 * Simple inline-SVG pictograms (24x24 viewBox), one per POI category, drawn with a rounded
 * stroke so they stay legible at small sizes. No external icon font / network.
 */
const ICONS: Record<PoiCategory, ReactNode> = {
  // graduation cap
  school: (
    <>
      <path d="M2 9.5 12 4.5l10 5-10 5-10-5Z" fill="currentColor" />
      <path d="M6.5 12.5v4.2c0 1.2 2.5 2.6 5.5 2.6s5.5-1.4 5.5-2.6v-4.2" />
      <path d="M22 9.5v6" />
    </>
  ),
  // medical cross
  hospital: <path d="M9.5 3.5h5v6h6v5h-6v6h-5v-6h-6v-5h6v-6Z" fill="currentColor" />,
  // shopping bag
  mall: (
    <>
      <path d="M5 8.5h14l-1 11.5H6L5 8.5Z" fill="currentColor" />
      <path d="M8.5 10.5V7a3.5 3.5 0 0 1 7 0v3.5" />
    </>
  ),
  // airplane
  airport: (
    <path
      d="M21.5 15.2v-1.9l-8-5V4a1.5 1.5 0 0 0-3 0v4.3l-8 5v1.9l8-2.4v4.2l-2 1.5v1.6l3.5-1 3.5 1v-1.6l-2-1.5v-4.2l8 2.4Z"
      fill="currentColor"
      stroke="none"
    />
  ),
  // train front
  metro: (
    <>
      <rect x="5.5" y="3" width="13" height="14" rx="3.5" fill="currentColor" />
      <path d="M8.5 17 6.5 21M15.5 17l2 4" />
      <circle cx="9" cy="13.5" r="1.1" fill="#0b0b0b" stroke="none" opacity="0.55" />
      <circle cx="15" cy="13.5" r="1.1" fill="#0b0b0b" stroke="none" opacity="0.55" />
      <rect x="8" y="6" width="8" height="4" rx="1" fill="#0b0b0b" stroke="none" opacity="0.55" />
    </>
  ),
  // road with a dashed center line
  highway: (
    <>
      <path d="M8.5 3 4 21M15.5 3 20 21" />
      <path d="M12 4.5v3M12 10.5v3M12 16.5v3" />
    </>
  ),
  // tree
  park: (
    <>
      <circle cx="12" cy="9" r="6" fill="currentColor" />
      <path d="M12 15v6" />
    </>
  ),
  // generic place marker
  other: (
    <>
      <path
        d="M12 21.5s-6.5-5.8-6.5-11.2a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11.2-6.5 11.2Z"
        fill="currentColor"
      />
      <circle cx="12" cy="10.2" r="2.3" fill="#0b0b0b" stroke="none" opacity="0.55" />
    </>
  ),
};

export const POI_CATEGORIES = Object.keys(ICONS) as PoiCategory[];

export interface CategoryIconProps {
  category: PoiCategory;
  /** Rendered size in px. */
  size: number;
  /** Stroke / fill color (default white). */
  color?: string;
}

export function CategoryIcon({ category, size, color = '#ffffff' }: CategoryIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ color, display: 'block' }}
      aria-hidden="true"
    >
      {ICONS[category]}
    </svg>
  );
}
