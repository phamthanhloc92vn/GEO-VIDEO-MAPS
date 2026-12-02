import { timingSafeEqual } from './crypto.js';
import type { Env } from './env.js';
import { misconfigured, unauthorized } from './errors.js';

/** Extracts the token of "Authorization: Bearer <token>" (null when absent or malformed). */
export function bearerToken(request: Request): string | null {
  const header = request.headers.get('authorization');
  if (!header) return null;
  const m = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return m?.[1] ?? null;
}

/**
 * True when the request carries a valid API key. Keys are compared in constant time and every
 * configured key is always checked (no early exit), so timing reveals neither which key matched nor
 * how long the secret is. API_KEY may hold several comma-separated keys to rotate them.
 */
export async function hasValidApiKey(request: Request, env: Env): Promise<boolean> {
  const keys = (env.API_KEY ?? '')
    .split(',')
    .map((k) => k.trim())
    .filter((k) => k.length >= 16);
  if (keys.length === 0) throw misconfigured('API_KEY chưa đặt hoặc ngắn hơn 16 ký tự');
  const token = bearerToken(request);
  if (token === null) return false;
  const results = await Promise.all(keys.map((k) => timingSafeEqual(token, k)));
  return results.some(Boolean);
}

export async function requireApiKey(request: Request, env: Env): Promise<void> {
  if (!(await hasValidApiKey(request, env))) throw unauthorized();
}
