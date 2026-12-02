import { hmacSha256, timingSafeEqual, toBase64Url } from './crypto.js';
import type { Config, Env } from './env.js';
import { misconfigured } from './errors.js';

/** What a token grants: one object, read only. */
export type TokenScope = 'asset' | 'render-file';

const message = (scope: TokenScope, id: string, exp: number) => `${scope}\n${id}\n${exp}`;

/** HMAC-SHA256 token (base64url) over scope + id + expiry (unix seconds). */
export async function signToken(
  secret: string,
  scope: TokenScope,
  id: string,
  exp: number,
): Promise<string> {
  return toBase64Url(await hmacSha256(secret, message(scope, id, exp)));
}

export type TokenCheck = 'ok' | 'missing' | 'expired' | 'invalid';

/** Checks `exp` and `sig` query parameters: not expired, and the HMAC matches (constant time). */
export async function verifyToken(
  secret: string,
  scope: TokenScope,
  id: string,
  params: URLSearchParams,
  nowSec: number,
): Promise<TokenCheck> {
  const expRaw = params.get('exp');
  const sig = params.get('sig');
  if (!expRaw || !sig) return 'missing';
  const exp = Number(expRaw);
  if (!Number.isInteger(exp) || exp <= 0) return 'invalid';
  const expected = await signToken(secret, scope, id, exp);
  const same = await timingSafeEqual(sig, expected);
  if (!same) return 'invalid';
  return exp < nowSec ? 'expired' : 'ok';
}

export function signingSecret(env: Env): string {
  const secret = env.ASSET_SIGNING_SECRET;
  if (!secret || secret.length < 16) {
    throw misconfigured('ASSET_SIGNING_SECRET chưa đặt hoặc ngắn hơn 16 ký tự');
  }
  return secret;
}

const safeFileName = (name: string): string =>
  name
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 80) || 'file';

export interface UrlSigner {
  /** URL a render backend (or a browser) can fetch the asset from. */
  assetUrl(
    asset: { id: string; r2Key: string; name: string | null },
    ttlSec: number,
  ): Promise<string>;
  /** URL to download a render output through the API. */
  renderFileUrl(renderId: string, name: string, ttlSec: number): Promise<string>;
}

export function createUrlSigner(env: Env, config: Config, nowSec: () => number): UrlSigner {
  return {
    async assetUrl(asset, ttlSec) {
      if (config.assetUrlMode === 'r2-public') {
        if (!config.r2PublicBaseUrl) {
          throw misconfigured('ASSET_URL_MODE=r2-public cần R2_PUBLIC_BASE_URL');
        }
        return `${config.r2PublicBaseUrl}/${asset.r2Key.split('/').map(encodeURIComponent).join('/')}`;
      }
      const exp = nowSec() + ttlSec;
      const sig = await signToken(signingSecret(env), 'asset', asset.id, exp);
      const file = encodeURIComponent(safeFileName(asset.name ?? asset.id));
      return `${config.publicBaseUrl}/assets/${asset.id}/${file}?exp=${exp}&sig=${sig}`;
    },
    async renderFileUrl(renderId, name, ttlSec) {
      const exp = nowSec() + ttlSec;
      const sig = await signToken(signingSecret(env), 'render-file', `${renderId}/${name}`, exp);
      return `${config.publicBaseUrl}/renders/${renderId}/files/${name}?exp=${exp}&sig=${sig}`;
    },
  };
}
