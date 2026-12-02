import type { LngLat } from '@geovideo/scene-spec';

/** Helpers that turn what people type into spec values (and back). Pure, no React. */

/** "1,5" and "1.5" both mean 1.5. Empty or garbage gives undefined. */
export function parseNumber(text: string): number | undefined {
  const t = text.trim().replace(/\s+/g, '').replace(',', '.');
  if (t === '' || !/^-?\d*\.?\d+(?:e[+-]?\d+)?$/i.test(t)) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

/** Vietnamese decimal comma for display: 1.5 -> "1,5". */
export function formatNumber(n: number | undefined, maxDecimals = 2): string {
  if (n === undefined || !Number.isFinite(n)) return '';
  const f = 10 ** maxDecimals;
  return String(Math.round(n * f) / f).replace('.', ',');
}

/** Empty (or blank) text means "not set": the schema wants the key absent, not "". */
export function emptyToUndefined(text: string): string | undefined {
  return text.trim() === '' ? undefined : text;
}

/** "1, 3, 5" -> [1, 3, 5]. Keeps positive numbers only, sorted and unique; none left -> undefined. */
export function parseRadiusList(text: string): number[] | undefined {
  const values = text
    .split(/[\s;]+|,(?=\s)/)
    .map((t) => parseNumber(t))
    .filter((n): n is number => n !== undefined && n > 0);
  const unique = [...new Set(values)].sort((a, b) => a - b);
  return unique.length > 0 ? unique : undefined;
}

export const formatRadiusList = (values: number[] | undefined): string =>
  (values ?? []).map((v) => formatNumber(v)).join(', ');

/** "106.7655, 10.8467" (lng, lat) -> tuple; null when not two valid numbers in range. */
export function parseLngLat(text: string): LngLat | null {
  const parts = text.trim().split(/\s*[;,]\s*|\s+/);
  if (parts.length !== 2) return null;
  const lng = parseNumber((parts[0] ?? '').replace(',', '.'));
  const lat = parseNumber((parts[1] ?? '').replace(',', '.'));
  if (lng === undefined || lat === undefined) return null;
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return null;
  return [lng, lat];
}

export const formatLngLat = (p: LngLat): string => `${p[0].toFixed(5)}, ${p[1].toFixed(5)}`;

/** Splits lines of a textarea into non-empty trimmed lines. */
export function parseLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '');
}

/** A QR url must be a full http(s) address; blank means "none". */
export function normalizeUrl(text: string): string | undefined {
  const t = text.trim();
  if (t === '') return undefined;
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
}

/** Today as YYYY-MM-DD in local time. */
export function todayIso(now = new Date()): string {
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${m}-${d}`;
}
