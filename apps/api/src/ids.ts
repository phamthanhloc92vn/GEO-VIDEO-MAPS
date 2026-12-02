import { randomHex } from './crypto.js';

export const newAssetId = (): string => `ast_${randomHex(8)}`;
export const newRenderId = (): string => `rnd_${randomHex(8)}`;

export const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
/** Project ids are URL slugs. */
export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

/** "Căn hộ Sakura Riverside" -> "can-ho-sakura-riverside" (diacritics removed, đ -> d). */
export function slugify(text: string): string {
  const base = text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return base || 'project';
}

export const randomSlugSuffix = (): string => randomHex(2);
