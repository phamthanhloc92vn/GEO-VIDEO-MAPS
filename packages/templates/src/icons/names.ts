import { ICON_PATHS } from './paths.js';
import type { IconName } from './paths.js';

/** Synonyms (Vietnamese and English), compared after normalizeIconKey. */
const ALIASES: Record<string, IconName> = {
  swimming: 'pool',
  swimmingpool: 'pool',
  hoboi: 'pool',
  boi: 'pool',
  gym: 'dumbbell',
  fitness: 'dumbbell',
  phonggym: 'dumbbell',
  thehinh: 'dumbbell',
  park: 'tree',
  congvien: 'tree',
  cayxanh: 'tree',
  nature: 'tree',
  truonghoc: 'school',
  mamnon: 'school',
  education: 'school',
  graduation: 'school',
  mall: 'shop',
  store: 'shop',
  market: 'shop',
  supermarket: 'shop',
  shopping: 'shop',
  sieuthi: 'shop',
  trungtamthuongmai: 'shop',
  security: 'shield',
  safe: 'shield',
  anninh: 'shield',
  baove: 'shield',
  car: 'parking',
  garage: 'parking',
  baidoxe: 'parking',
  kids: 'playground',
  children: 'playground',
  swing: 'playground',
  sanchoi: 'playground',
  vuichoi: 'playground',
  barbecue: 'bbq',
  grill: 'bbq',
  nuong: 'bbq',
  sauna: 'spa',
  massage: 'spa',
  yoga: 'spa',
  relax: 'spa',
  flower: 'garden',
  plant: 'garden',
  vuon: 'garden',
  sanvuon: 'garden',
  internet: 'wifi',
  lift: 'elevator',
  thangmay: 'elevator',
  coffee: 'cafe',
  caphe: 'cafe',
  restaurant: 'cafe',
  clinic: 'hospital',
  health: 'hospital',
  medical: 'hospital',
  benhvien: 'hospital',
  yte: 'hospital',
};

/** Lowercase, strip Vietnamese diacritics (đ -> d) and everything that is not a-z0-9. */
export function normalizeIconKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/** Maps a spec icon string to a known icon; unknown, empty or missing falls back to `star`. */
export function resolveIconName(name: string | undefined): IconName {
  if (!name) return 'star';
  const key = normalizeIconKey(name);
  if (key in ICON_PATHS) return key as IconName;
  return ALIASES[key] ?? 'star';
}
