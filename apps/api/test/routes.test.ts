import { beforeEach, describe, expect, it } from 'vitest';
import { exampleSpec } from '@geovideo/scene-spec';
import { handleRequest } from '../src/app.js';
import { signToken } from '../src/signing.js';
import { mp4KeyFor, srtKeyFor } from '../src/queue/machine.js';
import { Repo } from '../src/repo.js';
import {
  API_KEY,
  BASE,
  SIGNING_SECRET,
  auth,
  createTestEnv,
  fakeBackends,
  jsonInit,
  specWithAssetRef,
} from './helpers.js';
import type { TestEnv } from './helpers.js';
import type { Env } from '../src/env.js';

let t: TestEnv;
let clock = 1_800_000_000_000; // ms
const now = () => clock;
const nowSec = () => Math.floor(clock / 1000);

const call = (path: string, init: RequestInit = {}, env: Env = t.env, backends = fakeBackends()) =>
  handleRequest(new Request(`${BASE}${path}`, init), env, { now, backends }, () => {});

const bodyOf = async (res: Response) => (await res.json()) as any;

beforeEach(async () => {
  t = await createTestEnv();
});

async function makeProject(id = 'p1', spec: unknown = exampleSpec) {
  const res = await call('/projects', jsonInit('POST', { id, name: 'Sakura', spec }));
  expect(res.status).toBe(201);
  return bodyOf(res);
}

async function uploadPng(
  projectId = 'p1',
  bytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
) {
  const res = await call(`/projects/${projectId}/assets?name=a.png`, {
    method: 'POST',
    headers: auth({ 'content-type': 'image/png', 'content-length': String(bytes.length) }),
    body: bytes,
  });
  return { res, body: await bodyOf(res) };
}

describe('health and routing', () => {
  it('GET /health is public and minimal; with the key it shows the configuration', async () => {
    const pub = await bodyOf(await call('/health'));
    expect(pub.ok).toBe(true);
    expect(pub.renderBackends).toBeUndefined();
    const priv = await bodyOf(await call('/health', { headers: auth() }));
    expect(priv).toMatchObject({
      ok: true,
      renderBackends: ['local'],
      tts: false,
      assetUrlMode: 'signed',
    });
  });

  it('answers unknown paths with JSON 404 and wrong methods with 405 + Allow', async () => {
    const nf = await call('/nope', { headers: auth() });
    expect(nf.status).toBe(404);
    expect((await bodyOf(nf)).error.code).toBe('not_found');
    const na = await call('/projects/p1', { method: 'DELETE', headers: auth() });
    expect(na.status).toBe(405);
    expect(na.headers.get('allow')).toMatch(/GET/);
    expect(na.headers.get('allow')).toMatch(/PUT/);
  });

  it('treats a malformed percent-escape as not found, not as a crash', async () => {
    const res = await call('/projects/%E0%A4%A', { headers: auth() });
    expect(res.status).toBe(404);
  });
});

describe('authentication', () => {
  it('rejects a missing key with 401, a WWW-Authenticate header and a Vietnamese message', async () => {
    const res = await call('/projects');
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toMatch(/Bearer/);
    const body = await bodyOf(res);
    expect(body.error.code).toBe('unauthorized');
    expect(body.error.message).toMatch(/khoá API/);
  });

  it.each([
    ['wrong key', 'Bearer wrong-key-0123456789abcdef'],
    ['basic scheme', `Basic ${API_KEY}`],
    ['bare token', API_KEY],
    ['empty bearer', 'Bearer '],
  ])('rejects %s', async (_n, header) => {
    expect((await call('/projects', { headers: { authorization: header } })).status).toBe(401);
  });

  it('accepts the key, and any key of a comma separated rotation list', async () => {
    expect((await call('/projects', { headers: auth() })).status).toBe(200);
    const rotated = { ...t.env, API_KEY: `old-key-0123456789abcdef0,${API_KEY}` } as Env;
    expect((await call('/projects', { headers: auth() }, rotated)).status).toBe(200);
    expect(
      (
        await call(
          '/projects',
          { headers: { authorization: 'Bearer old-key-0123456789abcdef0' } },
          rotated,
        )
      ).status,
    ).toBe(200);
  });

  it('fails closed when API_KEY is missing or too short', async () => {
    for (const key of ['', 'short']) {
      const res = await call('/projects', { headers: auth() }, { ...t.env, API_KEY: key } as Env);
      expect(res.status).toBe(500);
      expect((await bodyOf(res)).error.code).toBe('misconfigured');
    }
  });

  it('does not leak the key in error bodies', async () => {
    const res = await call('/projects', {
      headers: { authorization: 'Bearer wrong-key-0123456789abcdef' },
    });
    expect(JSON.stringify(await bodyOf(res))).not.toContain('wrong-key');
  });
});

describe('CORS', () => {
  it('echoes only allowed origins, never * and never credentials', async () => {
    const ok = await call('/projects', { headers: auth({ origin: 'https://app.test' }) });
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://app.test');
    expect(ok.headers.get('vary')).toMatch(/Origin/);
    expect(ok.headers.get('access-control-allow-credentials')).toBeNull();
    const bad = await call('/projects', { headers: auth({ origin: 'https://evil.test' }) });
    expect(bad.headers.get('access-control-allow-origin')).toBeNull();
    expect(bad.status).toBe(200); // not a CORS enforcement point: browsers block the read
  });

  it('answers preflight for allowed origins only', async () => {
    const pre = await call('/projects', {
      method: 'OPTIONS',
      headers: { origin: 'https://app.test', 'access-control-request-method': 'POST' },
    });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-origin')).toBe('https://app.test');
    expect(pre.headers.get('access-control-allow-headers')).toMatch(/Authorization/);
    expect(pre.headers.get('access-control-allow-methods')).toMatch(/PUT/);
    const bad = await call('/projects', {
      method: 'OPTIONS',
      headers: { origin: 'https://evil.test' },
    });
    expect(bad.status).toBe(403);
  });

  it('ignores a wildcard in the allowlist', async () => {
    const env = { ...t.env, CORS_ALLOWED_ORIGINS: '*' } as Env;
    const res = await call('/projects', { headers: auth({ origin: 'https://x.test' }) }, env);
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('projects', () => {
  it('creates, reads, lists and updates a project', async () => {
    const created = await makeProject('p1');
    expect(created.project.id).toBe('p1');
    expect(created.project.spec.meta.title).toBe(exampleSpec.meta.title);
    expect(created.warnings).toEqual([]);

    const got = await bodyOf(await call('/projects/p1', { headers: auth() }));
    expect(got.project.name).toBe('Sakura');
    expect(got.assets).toEqual([]);

    const list = await bodyOf(await call('/projects', { headers: auth() }));
    expect(list.projects.map((p: any) => p.id)).toEqual(['p1']);

    clock += 1000;
    const spec = structuredClone(exampleSpec);
    spec.meta.title = 'Tiêu đề mới';
    const put = await call('/projects/p1', jsonInit('PUT', { name: 'Tên mới', spec }));
    expect(put.status).toBe(200);
    const updated = (await bodyOf(put)).project;
    expect(updated.name).toBe('Tên mới');
    expect(updated.spec.meta.title).toBe('Tiêu đề mới');
    expect(updated.updatedAt).toBeGreaterThan(updated.createdAt);
  });

  it('generates a slug id from the name (diacritics removed) and avoids collisions', async () => {
    const a = await bodyOf(
      await call('/projects', jsonInit('POST', { name: 'Căn hộ Đẹp Sakura', spec: exampleSpec })),
    );
    expect(a.project.id).toBe('can-ho-dep-sakura');
    const b = await bodyOf(
      await call('/projects', jsonInit('POST', { name: 'Căn hộ Đẹp Sakura' })),
    );
    expect(b.project.id).toMatch(/^can-ho-dep-sakura-[0-9a-f]{4}$/);
    expect(b.project.spec.meta.title).toBe('Căn hộ Đẹp Sakura'); // started from the example, retitled
  });

  it('refuses a duplicate or malformed id', async () => {
    await makeProject('dup');
    const dup = await call(
      '/projects',
      jsonInit('POST', { id: 'dup', name: 'x', spec: exampleSpec }),
    );
    expect(dup.status).toBe(409);
    expect((await bodyOf(dup)).error.code).toBe('project_exists');
    const bad = await call(
      '/projects',
      jsonInit('POST', { id: 'Bad Id!', name: 'x', spec: exampleSpec }),
    );
    expect(bad.status).toBe(400);
  });

  it('returns the validation issues of an invalid spec (422) and keeps the stored one', async () => {
    await makeProject('p1');
    const broken = structuredClone(exampleSpec) as any;
    broken.scenes[0].durationSec = -3;
    delete broken.project.name;
    const res = await call('/projects/p1', jsonInit('PUT', { spec: broken }));
    expect(res.status).toBe(422);
    const body = await bodyOf(res);
    expect(body.error.code).toBe('invalid_spec');
    const paths = body.error.details.issues.map((i: any) => i.path);
    expect(paths).toContain('project.name');
    expect(paths.some((p: string) => p.startsWith('scenes.0'))).toBe(true);
    const still = await bodyOf(await call('/projects/p1', { headers: auth() }));
    expect(still.project.spec.scenes[0].durationSec).toBe(exampleSpec.scenes[0]?.durationSec);
    const create = await call('/projects', jsonInit('POST', { name: 'x', spec: { nope: true } }));
    expect(create.status).toBe(422);
  });

  it('validates the brief with the ai-script schema', async () => {
    const bad = await call(
      '/projects',
      jsonInit('POST', { name: 'x', spec: exampleSpec, brief: { name: 'only' } }),
    );
    expect(bad.status).toBe(422);
    expect((await bodyOf(bad)).error.code).toBe('invalid_brief');
    const ok = await call(
      '/projects',
      jsonInit('POST', {
        id: 'withbrief',
        name: 'x',
        spec: exampleSpec,
        brief: { name: 'Sakura', address: 'Thủ Đức', description: 'Căn hộ ven sông' },
      }),
    );
    expect(ok.status).toBe(201);
    expect((await bodyOf(ok)).project.brief.name).toBe('Sakura');
  });

  it('warns about asset: references that were not uploaded', async () => {
    const res = await call(
      '/projects',
      jsonInit('POST', { id: 'w', name: 'w', spec: specWithAssetRef('ast_missing') }),
    );
    expect((await bodyOf(res)).warnings).toEqual(['asset:ast_missing chưa được tải lên']);
  });

  it('404s for unknown projects and rejects unknown fields', async () => {
    expect((await call('/projects/none', { headers: auth() })).status).toBe(404);
    expect((await call('/projects/none', jsonInit('PUT', { name: 'x' }))).status).toBe(404);
    await makeProject('p1');
    const res = await call('/projects/p1', jsonInit('PUT', { surprise: 1 }));
    expect(res.status).toBe(400);
  });
});

describe('request body limits', () => {
  it('rejects a declared JSON body above the limit before reading it', async () => {
    const res = await call('/projects', {
      method: 'POST',
      headers: auth({
        'content-type': 'application/json',
        'content-length': String(2 * 1024 * 1024),
      }),
      body: '{}',
    });
    expect(res.status).toBe(413);
    expect((await bodyOf(res)).error.code).toBe('payload_too_large');
  });

  it('counts the stream when there is no Content-Length', async () => {
    const env = { ...t.env, MAX_JSON_BYTES: '2048' } as Env;
    const big = JSON.stringify({ name: 'x', pad: 'y'.repeat(5000) });
    const res = await call(
      '/projects',
      { method: 'POST', headers: auth({ 'content-type': 'application/json' }), body: big },
      env,
    );
    expect(res.status).toBe(413);
  });

  it('requires JSON content type and valid JSON', async () => {
    const wrongType = await call('/projects', {
      method: 'POST',
      headers: auth({ 'content-type': 'text/plain' }),
      body: '{}',
    });
    expect(wrongType.status).toBe(415);
    const bad = await call('/projects', {
      method: 'POST',
      headers: auth({ 'content-type': 'application/json' }),
      body: '{oops',
    });
    expect(bad.status).toBe(400);
    expect((await bodyOf(bad)).error.code).toBe('invalid_json');
  });
});

describe('asset upload', () => {
  it('stores a raw upload in R2, records it and returns the spec url', async () => {
    await makeProject('p1');
    const { res, body } = await uploadPng();
    expect(res.status).toBe(201);
    expect(body.asset).toMatchObject({
      kind: 'image',
      contentType: 'image/png',
      sizeBytes: 10,
      name: 'a.png',
      projectId: 'p1',
    });
    expect(body.asset.specUrl).toBe(`asset:${body.asset.id}`);
    expect(body.specAsset).toEqual({
      id: body.asset.id,
      kind: 'image',
      url: `asset:${body.asset.id}`,
    });
    expect(body.asset.previewUrl).toMatch(
      new RegExp(`^${BASE}/assets/${body.asset.id}/a\\.png\\?exp=\\d+&sig=`),
    );
    expect(t.r2.objects.has(`projects/p1/assets/${body.asset.id}`)).toBe(true);
    const project = await bodyOf(await call('/projects/p1', { headers: auth() }));
    expect(project.assets).toHaveLength(1);
  });

  it('accepts multipart/form-data and an explicit kind', async () => {
    await makeProject('p1');
    const form = new FormData();
    form.set('file', new File([new Uint8Array(20)], 'Logo Công ty.png', { type: 'image/png' }));
    form.set('kind', 'logo');
    const packed = new Response(form);
    const bytes = new Uint8Array(await packed.arrayBuffer());
    const res = await call('/projects/p1/assets', {
      method: 'POST',
      headers: auth({
        'content-type': packed.headers.get('content-type') ?? '',
        'content-length': String(bytes.length),
      }),
      body: bytes,
    });
    expect(res.status).toBe(201);
    const body = await bodyOf(res);
    expect(body.asset).toMatchObject({ kind: 'logo', name: 'Logo Công ty.png', sizeBytes: 20 });
  });

  it('classifies audio and refuses an unknown image kind', async () => {
    await makeProject('p1');
    const res = await call('/projects/p1/assets?name=nhac.m4a', {
      method: 'POST',
      headers: auth({ 'content-type': 'audio/mp4', 'content-length': '4' }),
      body: new Uint8Array(4),
    });
    expect((await bodyOf(res)).asset.kind).toBe('audio');
    const badKind = await call('/projects/p1/assets?kind=floorplan2', {
      method: 'POST',
      headers: auth({ 'content-type': 'image/png', 'content-length': '4' }),
      body: new Uint8Array(4),
    });
    expect(badKind.status).toBe(400);
  });

  it('enforces the size limit (declared) and requires Content-Length', async () => {
    await makeProject('p1');
    const env = { ...t.env, MAX_UPLOAD_BYTES: '2048' } as Env;
    const big = await call(
      '/projects/p1/assets',
      {
        method: 'POST',
        headers: auth({ 'content-type': 'image/png', 'content-length': '5000' }),
        body: new Uint8Array(5000),
      },
      env,
    );
    expect(big.status).toBe(413);
    expect(t.r2.objects.size).toBe(0);
    const noLength = await call('/projects/p1/assets', {
      method: 'POST',
      headers: auth({ 'content-type': 'image/png' }),
      body: new Uint8Array(10),
    });
    expect(noLength.status).toBe(411);
  });

  it('allows only image/* and audio/*', async () => {
    await makeProject('p1');
    for (const type of [
      'text/html',
      'application/pdf',
      'video/mp4',
      'image/',
      'image/png; ../x',
      '',
    ]) {
      const res = await call('/projects/p1/assets', {
        method: 'POST',
        headers: auth({ 'content-type': type, 'content-length': '4' }),
        body: new Uint8Array(4),
      });
      // "image/png; ../x" is image/png with a parameter: allowed. Everything else is not.
      expect(res.status, type).toBe(type.startsWith('image/png') ? 201 : 415);
    }
  });

  it('rejects empty files, unknown projects and a lying length without keeping data', async () => {
    await makeProject('p1');
    const empty = await call('/projects/p1/assets', {
      method: 'POST',
      headers: auth({ 'content-type': 'image/png', 'content-length': '0' }),
      body: new Uint8Array(0),
    });
    expect(empty.status).toBe(400);
    const nope = await call('/projects/none/assets', {
      method: 'POST',
      headers: auth({ 'content-type': 'image/png', 'content-length': '4' }),
      body: new Uint8Array(4),
    });
    expect(nope.status).toBe(404);
    const lie = await call('/projects/p1/assets', {
      method: 'POST',
      headers: auth({ 'content-type': 'image/png', 'content-length': '50' }),
      body: new Uint8Array(4),
    });
    expect(lie.status).toBe(400);
    expect(t.r2.objects.size).toBe(0);
  });

  it('requires the API key', async () => {
    await makeProject('p1');
    const res = await call('/projects/p1/assets', {
      method: 'POST',
      headers: { 'content-type': 'image/png', 'content-length': '4' },
      body: new Uint8Array(4),
    });
    expect(res.status).toBe(401);
  });
});

describe('GET /assets/:id (Bearer or signed URL)', () => {
  async function asset() {
    await makeProject('p1');
    const { body } = await uploadPng(
      'p1',
      new Uint8Array(Array.from({ length: 100 }, (_, i) => i)),
    );
    return body.asset as { id: string };
  }
  const sig = (id: string, exp: number) => signToken(SIGNING_SECRET, 'asset', id, exp);

  it('serves with the Bearer key', async () => {
    const a = await asset();
    const res = await call(`/assets/${a.id}`, { headers: auth() });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('content-length')).toBe('100');
    expect(res.headers.get('accept-ranges')).toBe('bytes');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-security-policy')).toMatch(/sandbox/);
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    expect(new Uint8Array(await res.arrayBuffer())).toHaveLength(100);
  });

  it('serves with a valid signed URL (any file name) and allows cross-origin reads of it', async () => {
    const a = await asset();
    const exp = nowSec() + 600;
    const res = await call(`/assets/${a.id}/whatever.png?exp=${exp}&sig=${await sig(a.id, exp)}`, {
      headers: { origin: 'https://render.example' },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('access-control-allow-credentials')).toBeNull();
  });

  it('rejects: no credentials (401), expired, tampered, signature of another asset (403)', async () => {
    const a = await asset();
    expect((await call(`/assets/${a.id}`)).status).toBe(401);
    const past = nowSec() - 1;
    const expired = await call(`/assets/${a.id}?exp=${past}&sig=${await sig(a.id, past)}`);
    expect(expired.status).toBe(403);
    expect((await bodyOf(expired)).error.message).toMatch(/hết hạn/);
    const exp = nowSec() + 600;
    const good = await sig(a.id, exp);
    expect((await call(`/assets/${a.id}?exp=${exp}&sig=${good.slice(0, -2)}xx`)).status).toBe(403);
    expect((await call(`/assets/${a.id}?exp=${exp + 1}&sig=${good}`)).status).toBe(403); // exp is signed
    expect(
      (await call(`/assets/${a.id}?exp=${exp}&sig=${await sig('ast_other', exp)}`)).status,
    ).toBe(403);
    // a render-file signature is not an asset signature (scope is signed)
    const rf = await signToken(SIGNING_SECRET, 'render-file', a.id, exp);
    expect((await call(`/assets/${a.id}?exp=${exp}&sig=${rf}`)).status).toBe(403);
    expect((await call(`/assets/${a.id}?exp=abc&sig=${good}`)).status).toBe(403);
  });

  it('supports range requests (206), suffix ranges, 416, HEAD and conditional GET', async () => {
    const a = await asset();
    const h = auth();
    const part = await call(`/assets/${a.id}`, { headers: { ...h, range: 'bytes=10-19' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 10-19/100');
    expect(part.headers.get('content-length')).toBe('10');
    expect(Array.from(new Uint8Array(await part.arrayBuffer()))).toEqual(
      Array.from({ length: 10 }, (_, i) => 10 + i),
    );

    const open = await call(`/assets/${a.id}`, { headers: { ...h, range: 'bytes=95-' } });
    expect(open.headers.get('content-range')).toBe('bytes 95-99/100');
    const suffix = await call(`/assets/${a.id}`, { headers: { ...h, range: 'bytes=-5' } });
    expect(suffix.headers.get('content-range')).toBe('bytes 95-99/100');
    const clamped = await call(`/assets/${a.id}`, { headers: { ...h, range: 'bytes=90-9999' } });
    expect(clamped.headers.get('content-range')).toBe('bytes 90-99/100');

    const bad = await call(`/assets/${a.id}`, { headers: { ...h, range: 'bytes=500-600' } });
    expect(bad.status).toBe(416);
    expect(bad.headers.get('content-range')).toBe('bytes */100');

    const head = await call(`/assets/${a.id}`, { method: 'HEAD', headers: h });
    expect(head.status).toBe(200);
    expect(head.headers.get('content-length')).toBe('100');
    expect(await head.text()).toBe('');

    const etag = (await call(`/assets/${a.id}`, { headers: h })).headers.get('etag') as string;
    const cond = await call(`/assets/${a.id}`, { headers: { ...h, 'if-none-match': etag } });
    expect(cond.status).toBe(304);
  });

  it('404s for an unknown asset', async () => {
    expect((await call('/assets/ast_nope', { headers: auth() })).status).toBe(404);
  });
});

describe('renders', () => {
  const localOk = fakeBackends();

  it('enqueues a render: 202, row in D1, one queue message with tick 0', async () => {
    await makeProject('p1');
    const res = await call(
      '/projects/p1/renders',
      jsonInit('POST', { voiceover: false }),
      t.env,
      localOk,
    );
    expect(res.status).toBe(202);
    const body = await bodyOf(res);
    expect(body.renderId).toMatch(/^rnd_[0-9a-f]{16}$/);
    expect(res.headers.get('location')).toBe(`/renders/${body.renderId}`);
    expect(t.queue.sent).toHaveLength(1);
    expect(t.queue.sent[0]?.body).toEqual({ renderId: body.renderId, tick: 0, attempt: 0 });
    const row = await new Repo(t.env.DB).getRender(body.renderId);
    expect(row).toMatchObject({
      state: 'queued',
      backend: 'local',
      quality: 'preview720',
      voiceover: false,
    });
    expect(row?.deadlineAt).toBe(clock + 45 * 60_000);

    const status = await bodyOf(await call(`/renders/${body.renderId}`, { headers: auth() }));
    expect(status.render).toMatchObject({
      id: body.renderId,
      state: 'queued',
      progress: 0,
      outputs: {},
      error: null,
    });
  });

  it('accepts an empty body (all defaults) and validates the options', async () => {
    await makeProject('p1');
    const withTts = fakeBackends({ tts: { synthesize: async () => ({}) as never } });
    const empty = await call(
      '/projects/p1/renders',
      { method: 'POST', headers: auth({ 'content-length': '0' }) },
      t.env,
      withTts,
    );
    expect(empty.status).toBe(202);
    const speed = await call(
      '/projects/p1/renders',
      jsonInit('POST', { voiceSpeed: 2 }),
      t.env,
      localOk,
    );
    expect(speed.status).toBe(422);
    expect((await bodyOf(speed)).error.code).toBe('invalid_voice');
    const q = await call(
      '/projects/p1/renders',
      jsonInit('POST', { quality: 'ultra' }),
      t.env,
      localOk,
    );
    expect(q.status).toBe(400);
  });

  it('refuses a voice-over when the TTS service is not configured, but not a silent render', async () => {
    await makeProject('p1');
    const res = await call('/projects/p1/renders', jsonInit('POST', {}), t.env, localOk);
    expect(res.status).toBe(400);
    expect((await bodyOf(res)).error.code).toBe('tts_unavailable');
    const silent = await call(
      '/projects/p1/renders',
      jsonInit('POST', { voiceover: false }),
      t.env,
      localOk,
    );
    expect(silent.status).toBe(202);
  });

  it('reports an unconfigured backend naming the missing variables', async () => {
    await makeProject('p1');
    const env = { ...t.env, RENDER_BACKEND: 'lambda' } as Env;
    const res = await handleRequest(
      new Request(`${BASE}/projects/p1/renders`, jsonInit('POST', { voiceover: false })),
      env,
      { now },
      () => {},
    );
    expect(res.status).toBe(400);
    const body = await bodyOf(res);
    expect(body.error.code).toBe('backend_unavailable');
    expect(body.error.details.missing).toContain('REMOTION_FUNCTION_NAME');
  });

  it('refuses a spec that references assets that were never uploaded', async () => {
    await makeProject('p2', specWithAssetRef('ast_ghost'));
    const res = await call(
      '/projects/p2/renders',
      jsonInit('POST', { voiceover: false }),
      t.env,
      localOk,
    );
    expect(res.status).toBe(422);
    const body = await bodyOf(res);
    expect(body.error.code).toBe('missing_asset');
    expect(body.error.details.missing).toEqual(['ast_ghost']);
    expect(t.queue.sent).toHaveLength(0);
  });

  it('limits the number of active renders (429)', async () => {
    await makeProject('p1');
    const env = { ...t.env, MAX_ACTIVE_RENDERS: '2' } as Env;
    for (let i = 0; i < 2; i++) {
      expect(
        (await call('/projects/p1/renders', jsonInit('POST', { voiceover: false }), env, localOk))
          .status,
      ).toBe(202);
    }
    const third = await call(
      '/projects/p1/renders',
      jsonInit('POST', { voiceover: false }),
      env,
      localOk,
    );
    expect(third.status).toBe(429);
    expect((await bodyOf(third)).error.code).toBe('too_many_active_renders');
  });

  it('marks the render failed if the queue is unavailable', async () => {
    await makeProject('p1');
    const env = {
      ...t.env,
      RENDER_QUEUE: {
        send: async () => {
          throw new Error('queue down');
        },
      },
    } as unknown as Env;
    const res = await call(
      '/projects/p1/renders',
      jsonInit('POST', { voiceover: false }),
      env,
      localOk,
    );
    expect(res.status).toBe(500);
    const list = await bodyOf(await call('/projects/p1/renders', { headers: auth() }));
    expect(list.renders[0]).toMatchObject({ state: 'failed', error: { code: 'enqueue_failed' } });
  });

  it('cancels a queued render immediately, and refuses to cancel a finished one', async () => {
    await makeProject('p1');
    const { renderId } = await bodyOf(
      await call('/projects/p1/renders', jsonInit('POST', { voiceover: false }), t.env, localOk),
    );
    const res = await call(`/renders/${renderId}/cancel`, { method: 'POST', headers: auth() });
    expect(res.status).toBe(202);
    expect((await bodyOf(res)).render).toMatchObject({ state: 'cancelled', cancelRequested: true });
    const again = await call(`/renders/${renderId}/cancel`, { method: 'POST', headers: auth() });
    expect(again.status).toBe(409);
    expect(
      (await call('/renders/rnd_unknown/cancel', { method: 'POST', headers: auth() })).status,
    ).toBe(404);
  });

  it('flags the cancel of a running render for the state machine', async () => {
    await makeProject('p1');
    const { renderId } = await bodyOf(
      await call('/projects/p1/renders', jsonInit('POST', { voiceover: false }), t.env, localOk),
    );
    const repo = new Repo(t.env.DB, now);
    await repo.saveBackendHandle(renderId, { kind: 'fake' }, { mp4Key: mp4KeyFor(renderId) });
    const res = await call(`/renders/${renderId}/cancel`, { method: 'POST', headers: auth() });
    expect((await bodyOf(res)).render).toMatchObject({ state: 'rendering', cancelRequested: true });
  });

  describe('output files', () => {
    async function finishedRender() {
      await makeProject('p1');
      const { renderId } = await bodyOf(
        await call('/projects/p1/renders', jsonInit('POST', { voiceover: false }), t.env, localOk),
      );
      const mp4 = new Uint8Array(Array.from({ length: 1000 }, (_, i) => i % 251));
      await t.r2.put(mp4KeyFor(renderId), mp4, { httpMetadata: { contentType: 'video/mp4' } });
      await t.r2.put(srtKeyFor(renderId), '1\n00:00:00,000 --> 00:00:01,000\nXin chào\n');
      await t.env.DB.prepare('UPDATE renders SET mp4_key = ?, srt_key = ? WHERE id = ?')
        .bind(mp4KeyFor(renderId), srtKeyFor(renderId), renderId)
        .run();
      await new Repo(t.env.DB, now).markDone(renderId, { durationSec: 56 });
      return { renderId, mp4 };
    }

    it('lists signed download URLs for a finished render and serves them with range support', async () => {
      const { renderId, mp4 } = await finishedRender();
      const status = (await bodyOf(await call(`/renders/${renderId}`, { headers: auth() }))).render;
      expect(status.state).toBe('done');
      expect(status.outputs.mp4).toMatchObject({
        name: 'video.mp4',
        sizeBytes: 1000,
        contentType: 'video/mp4',
      });
      expect(status.outputs.srt.name).toBe('subtitles.srt');
      const url = new URL(status.outputs.mp4.url);
      expect(url.origin).toBe(BASE);

      const full = await call(`${url.pathname}${url.search}`);
      expect(full.status).toBe(200);
      expect(full.headers.get('content-type')).toBe('video/mp4');
      expect(new Uint8Array(await full.arrayBuffer())).toEqual(mp4);

      const part = await call(`${url.pathname}${url.search}`, {
        headers: { range: 'bytes=100-199' },
      });
      expect(part.status).toBe(206);
      expect(part.headers.get('content-range')).toBe('bytes 100-199/1000');
      expect(new Uint8Array(await part.arrayBuffer())).toEqual(mp4.slice(100, 200));

      const srt = new URL(status.outputs.srt.url);
      const srtRes = await call(`${srt.pathname}${srt.search}`);
      expect(srtRes.headers.get('content-type')).toMatch(/x-subrip/);
      expect(await srtRes.text()).toContain('Xin chào');
    });

    it('a signature of one file does not open another, and expired links are refused', async () => {
      const { renderId } = await finishedRender();
      const status = (await bodyOf(await call(`/renders/${renderId}`, { headers: auth() }))).render;
      const mp4 = new URL(status.outputs.mp4.url);
      const swapped = await call(`/renders/${renderId}/files/subtitles.srt${mp4.search}`);
      expect(swapped.status).toBe(403);
      expect((await call(`/renders/${renderId}/files/video.mp4`)).status).toBe(401);
      expect((await call(`/renders/${renderId}/files/video.mp4`, { headers: auth() })).status).toBe(
        200,
      );
      expect((await call(`/renders/${renderId}/files/evil.txt`, { headers: auth() })).status).toBe(
        404,
      );
      clock += 2 * 3600 * 1000;
      const expired = await call(`${mp4.pathname}${mp4.search}`);
      expect(expired.status).toBe(403);
    });

    it('has no downloads before the render is done', async () => {
      await makeProject('p1');
      const { renderId } = await bodyOf(
        await call('/projects/p1/renders', jsonInit('POST', { voiceover: false }), t.env, localOk),
      );
      expect((await call(`/renders/${renderId}/files/video.mp4`, { headers: auth() })).status).toBe(
        404,
      );
    });
  });
});
