import { describe, expect, it } from 'vitest';
import { timingSafeEqual, toBase64Url, toHex } from '../src/crypto.js';
import { readConfig } from '../src/env.js';
import type { Env } from '../src/env.js';
import { corsHeaders, parseRange, readJson } from '../src/http.js';
import { slugify } from '../src/ids.js';
import { createUrlSigner, signToken, verifyToken } from '../src/signing.js';
import { assetRefId, collectAssetRefs } from '../src/spec-assets.js';

describe('timingSafeEqual', () => {
  it('compares equal and different strings of any length', async () => {
    expect(await timingSafeEqual('abc', 'abc')).toBe(true);
    expect(await timingSafeEqual('abc', 'abd')).toBe(false);
    expect(await timingSafeEqual('abc', 'abcd')).toBe(false);
    expect(await timingSafeEqual('', '')).toBe(true);
    expect(await timingSafeEqual('', 'a')).toBe(false);
    expect(await timingSafeEqual('Đáp án', 'Đáp án')).toBe(true);
  });
});

describe('encoding helpers', () => {
  it('hex and base64url', () => {
    expect(toHex(new Uint8Array([0, 15, 255]))).toBe('000fff');
    expect(toBase64Url(new Uint8Array([251, 255, 254]))).toBe('-__-');
  });
});

describe('signed tokens', () => {
  const secret = 'unit-signing-secret-0123456789';
  const params = (exp: number, sig: string) => new URLSearchParams({ exp: String(exp), sig });

  it('verifies, expires, and binds scope + id + expiry', async () => {
    const sig = await signToken(secret, 'asset', 'ast_1', 2000);
    expect(await verifyToken(secret, 'asset', 'ast_1', params(2000, sig), 1999)).toBe('ok');
    expect(await verifyToken(secret, 'asset', 'ast_1', params(2000, sig), 2000)).toBe('ok');
    expect(await verifyToken(secret, 'asset', 'ast_1', params(2000, sig), 2001)).toBe('expired');
    expect(await verifyToken(secret, 'asset', 'ast_2', params(2000, sig), 1)).toBe('invalid');
    expect(await verifyToken(secret, 'render-file', 'ast_1', params(2000, sig), 1)).toBe('invalid');
    expect(await verifyToken(secret, 'asset', 'ast_1', params(2001, sig), 1)).toBe('invalid');
    expect(
      await verifyToken('other-secret-0123456789abcd', 'asset', 'ast_1', params(2000, sig), 1),
    ).toBe('invalid');
    expect(await verifyToken(secret, 'asset', 'ast_1', new URLSearchParams(), 1)).toBe('missing');
    expect(
      await verifyToken(secret, 'asset', 'ast_1', new URLSearchParams({ exp: '2000' }), 1),
    ).toBe('missing');
    expect(await verifyToken(secret, 'asset', 'ast_1', params(-5, sig), 1)).toBe('invalid');
  });

  it('is deterministic and url safe', async () => {
    const a = await signToken(secret, 'asset', 'ast_1', 1);
    expect(a).toBe(await signToken(secret, 'asset', 'ast_1', 1));
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/); // 256 bit, no padding
  });

  it('builds API asset urls with a file name, or R2 public urls', async () => {
    const env = { ASSET_SIGNING_SECRET: secret, PUBLIC_BASE_URL: 'https://api.test/' } as Env;
    const signer = createUrlSigner(env, readConfig(env), () => 1000);
    const url = await signer.assetUrl({ id: 'ast_1', r2Key: 'k', name: 'Ảnh đẹp.png' }, 60);
    expect(url).toMatch(/^https:\/\/api\.test\/assets\/ast_1\/_nh_p\.png\?exp=1060&sig=/);
    const pub = {
      ...env,
      ASSET_URL_MODE: 'r2-public',
      R2_PUBLIC_BASE_URL: 'https://cdn.test',
    } as Env;
    expect(
      await createUrlSigner(pub, readConfig(pub), () => 0).assetUrl(
        { id: 'a', r2Key: 'projects/p 1/a b', name: null },
        1,
      ),
    ).toBe('https://cdn.test/projects/p%201/a%20b');
    const bad = { ...env, ASSET_URL_MODE: 'r2-public' } as Env;
    await expect(
      createUrlSigner(bad, readConfig(bad), () => 0).assetUrl(
        { id: 'a', r2Key: 'k', name: null },
        1,
      ),
    ).rejects.toThrow(/R2_PUBLIC_BASE_URL/);
    const noSecret = { ...env, ASSET_SIGNING_SECRET: 'short' } as Env;
    await expect(
      createUrlSigner(noSecret, readConfig(noSecret), () => 0).assetUrl(
        { id: 'a', r2Key: 'k', name: null },
        1,
      ),
    ).rejects.toThrow(/ASSET_SIGNING_SECRET/);
  });
});

describe('parseRange', () => {
  it.each([
    [null, 100, null],
    ['bytes=0-9', 100, { start: 0, end: 9 }],
    ['bytes=90-', 100, { start: 90, end: 99 }],
    ['bytes=-10', 100, { start: 90, end: 99 }],
    ['bytes=-500', 100, { start: 0, end: 99 }],
    ['bytes=50-5000', 100, { start: 50, end: 99 }],
    ['bytes=100-', 100, 'unsatisfiable'],
    ['bytes=60-50', 100, 'unsatisfiable'],
    ['bytes=-0', 100, 'unsatisfiable'],
    ['bytes=0-1,5-9', 100, null], // multiple ranges: serve everything
    ['items=0-1', 100, null],
    ['bytes=-', 100, null],
    ['garbage', 100, null],
  ])('%s of %i bytes', (header, size, expected) => {
    expect(parseRange(header, size)).toEqual(expected);
  });
});

describe('readJson', () => {
  const req = (body: BodyInit | null, headers: Record<string, string> = {}) =>
    new Request('https://x.test/', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body,
    });
  it('parses within the limit and reports empty bodies', async () => {
    expect(await readJson(req('{"a":1}'), 100)).toEqual({ a: 1 });
    await expect(readJson(req(''), 100)).rejects.toMatchObject({ code: 'invalid_json' });
    await expect(readJson(req(null), 100)).rejects.toMatchObject({ code: 'invalid_json' });
  });
  it('accepts application/vnd.api+json style types and rejects other types', async () => {
    expect(
      await readJson(
        req('{}', { 'content-type': 'application/merge-patch+json; charset=utf-8' }),
        100,
      ),
    ).toEqual({});
    await expect(readJson(req('{}', { 'content-type': 'text/json' }), 100)).rejects.toMatchObject({
      status: 415,
    });
  });
  it('stops reading when the stream exceeds the limit', async () => {
    await expect(
      readJson(req(JSON.stringify({ pad: 'x'.repeat(500) })), 100),
    ).rejects.toMatchObject({ status: 413 });
  });
});

describe('cors helper', () => {
  it('ignores trailing slashes and never returns a wildcard for private routes', () => {
    const cfg = { corsOrigins: ['https://app.test'] };
    const r = (origin: string) => new Request('https://api.test/x', { headers: { origin } });
    expect(corsHeaders(r('https://app.test/'), cfg)['access-control-allow-origin']).toBe(
      'https://app.test/',
    );
    expect(
      corsHeaders(r('https://other.test'), cfg)['access-control-allow-origin'],
    ).toBeUndefined();
    expect(corsHeaders(new Request('https://api.test/x'), cfg)).toEqual({});
    expect(corsHeaders(r('https://other.test'), cfg, true)['access-control-allow-origin']).toBe(
      '*',
    );
  });
});

describe('config and ids', () => {
  it('reads defaults and ignores out-of-range numbers', () => {
    const c = readConfig({ PUBLIC_BASE_URL: 'https://a.test//' } as Env);
    expect(c).toMatchObject({
      publicBaseUrl: 'https://a.test',
      maxUploadBytes: 25 * 1024 * 1024,
      maxActiveRenders: 5,
      pollSeconds: 5,
      defaultBackend: 'lambda',
      ttsStore: 's3',
      assetUrlMode: 'signed',
      corsOrigins: [],
    });
    const odd = readConfig({
      POLL_SECONDS: '0',
      MAX_UPLOAD_BYTES: 'abc',
      MAX_ACTIVE_RENDERS: '1000',
      RENDER_BACKEND: 'local',
      TTS_STORE: 'inline',
    } as Env);
    expect(odd).toMatchObject({
      pollSeconds: 5,
      maxUploadBytes: 25 * 1024 * 1024,
      maxActiveRenders: 5,
      defaultBackend: 'local',
      ttsStore: 'inline',
    });
  });

  it('slugifies Vietnamese names', () => {
    expect(slugify('Căn hộ Đẹp, Q.1 — Sakura!')).toBe('can-ho-dep-q-1-sakura');
    expect(slugify('***')).toBe('project');
    expect(slugify('x'.repeat(100)).length).toBe(40);
  });

  it('collects asset: references', () => {
    expect(assetRefId('asset:ast_1')).toBe('ast_1');
    expect(assetRefId('https://x/asset:1')).toBeNull();
    expect(
      collectAssetRefs({
        assets: [{ url: 'asset:a' }, { url: 'sample/x.svg' }, { url: 'asset:b' }] as never,
      }),
    ).toEqual(['a', 'b']);
  });
});
