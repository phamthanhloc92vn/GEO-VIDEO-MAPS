/**
 * Line icons on a 24x24 grid (stroke-based, drawn with strokeWidth ~1.7, round caps/joins).
 * Each icon is a list of SVG path `d` strings so they can be "drawn on" with pathLength=1.
 */
const circle = (cx: number, cy: number, r: number): string =>
  `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;

const wave = (y: number): string =>
  `M2 ${y}c1.5-1.4 3-1.4 4.5 0s3 1.4 4.5 0 3-1.4 4.5 0 3 1.4 4.5 0`;

export const ICON_PATHS = {
  pool: [
    'M8 16V6a2 2 0 0 0-2-2',
    'M16 16V6a2 2 0 0 1 2-2',
    'M8 9h8',
    'M8 13h8',
    wave(19),
    wave(22.5),
  ],
  dumbbell: ['M7 7v10', 'M17 7v10', 'M4 9.5v5', 'M20 9.5v5', 'M7 12h10', 'M2 12h2', 'M20 12h2'],
  tree: [
    // two-tier pine with trunk and ground line (reads as "tree/park" even at small sizes)
    'M12 2.5l5 6.5h-2.8l4.3 6H5.5l4.3-6H7z',
    'M12 15v6',
    'M8 21h8',
  ],
  school: ['M2 9l10-5 10 5-10 5z', 'M6 11.5v4.5c0 1.5 3 3 6 3s6-1.5 6-3v-4.5', 'M22 9v6'],
  shop: ['M5 8h14l-1 12H6z', 'M9 8V6a3 3 0 0 1 6 0v2', 'M9.5 12.5a2.5 2.5 0 0 0 5 0'],
  shield: ['M12 3l8 3v6c0 4.5-3.2 8-8 9.5C7.2 20 4 16.5 4 12V6z', 'M8.5 12l2.5 2.5 4.5-5'],
  parking: [
    'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z',
    'M9.5 17V7h3.5a3 3 0 0 1 0 6H9.5',
  ],
  playground: [
    'M4 21L8 3',
    'M20 21L16 3',
    'M8 3h8',
    'M10 3.5V14',
    'M14 3.5V14',
    'M8.5 14.5h3',
    'M12.5 14.5h3',
    'M2 21h20',
  ],
  bbq: [
    'M4 11a8 8 0 0 0 16 0z',
    'M8 18l-2 4',
    'M16 18l2 4',
    'M9 3c-1 1.5 1 2.5 0 4',
    'M13 3c-1 1.5 1 2.5 0 4',
    'M17 4c-1 1.5 1 2.5 0 4',
  ],
  spa: [
    'M12 21C9 18 8.5 12 12 5c3.5 7 3 13 0 16z',
    'M12 21C7 21 3.5 17 3 11c4 .3 7 2.5 9 10z',
    'M12 21c5 0 8.5-4 9-10-4 .3-7 2.5-9 10z',
  ],
  garden: [
    'M12 21V11',
    'M12 14c-4 0-6-2.5-6-6 4 0 6 2.5 6 6z',
    'M12 11c0-4 2-6.5 6-6.5 0 4-2 6.5-6 6.5z',
    'M8 21h8',
  ],
  wifi: [
    'M5 12.5a10 10 0 0 1 14 0',
    'M8.5 16a5 5 0 0 1 7 0',
    'M2 8.8a15 15 0 0 1 20 0',
    'M12 19.5h.01',
  ],
  elevator: [
    'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z',
    'M12 3v18',
    'M6.5 10.5L9 7.5l2.5 3',
    'M12.5 13.5L15 16.5l2.5-3',
  ],
  cafe: [
    'M4 9h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z',
    'M17 10h1.5a2.5 2.5 0 0 1 0 5H17',
    'M8 3c-1 1.2 1 2.2 0 3.5',
    'M12 3c-1 1.2 1 2.2 0 3.5',
    'M3 21.5h15',
  ],
  hospital: [
    'M4 21V7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v14',
    'M2 21h20',
    'M12 8.5v5',
    'M9.5 11h5',
    'M10 21v-3h4v3',
  ],
  star: ['M12 3l2.8 5.8 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.3l1.1-6.2L3 9.7l6.2-.9z'],
  check: [circle(12, 12, 9), 'M7.5 12.5l3 3 6-6.5'],
} as const;

export type IconName = keyof typeof ICON_PATHS;
export const ICON_NAMES = Object.keys(ICON_PATHS) as IconName[];
