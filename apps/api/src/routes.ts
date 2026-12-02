import { z } from 'zod';
import { exampleSpec, parseVideoSpec } from '@geovideo/scene-spec';
import { resolveRoutes } from '@geovideo/geo-services';
import type { VideoSpec } from '@geovideo/scene-spec';
import { ProjectBriefSchema } from '@geovideo/ai-script/brief';
import { hasValidApiKey, requireApiKey } from './auth.js';
import type { AppContext } from './context.js';
import {
  ApiError,
  badRequest,
  forbidden,
  notFound,
  tooLarge,
  tooManyRequests,
  unauthorized,
  unprocessable,
  unsupportedMedia,
} from './errors.js';
import { GeocodeError, osrmLimiter, politeFetch, searchPlaces } from './geo.js';
import { json, readJson, serveR2Object } from './http.js';
import { ID_RE, SLUG_RE, newAssetId, newRenderId, randomSlugSuffix, slugify } from './ids.js';
import { isTerminal } from './models.js';
import type { Asset, AssetKind, Project, Render } from './models.js';
import { verifyToken } from './signing.js';
import { signingSecret } from './signing.js';
import { assetRef, collectAssetRefs, hasNarration } from './spec-assets.js';

export interface RouteRequest {
  request: Request;
  url: URL;
  params: Record<string, string>;
  ctx: AppContext;
}

/** `bearer`: API key required; `signed`: API key OR a valid signed URL; `none`: public. */
type AuthMode = 'bearer' | 'signed' | 'none';

interface Route {
  method: string;
  pattern: RegExp;
  auth: AuthMode;
  handler: (r: RouteRequest) => Promise<Response>;
}

/** Whether the request was authorized by a signed URL (not by the API key): CORS `*` is then fine. */
export const SIGNED_MARK = 'x-geovideo-signed';

const DOWNLOAD_URL_TTL_SEC = 3600;
const FILES: Record<
  string,
  { key: (r: Render) => string | null; type: string; field: 'mp4' | 'srt' | 'preview' }
> = {
  'video.mp4': { key: (r) => r.mp4Key, type: 'video/mp4', field: 'mp4' },
  'subtitles.srt': {
    key: (r) => r.srtKey,
    type: 'application/x-subrip; charset=utf-8',
    field: 'srt',
  },
  'preview.mp4': { key: (r) => r.previewKey, type: 'video/mp4', field: 'preview' },
};

// ------------------------------------------------------------------ helpers

function paramId(value: string | undefined, what: string): string {
  if (!value || !ID_RE.test(value)) throw notFound(what);
  return value;
}

const issuesOf = (errors: { path: string; message: string }[]) => errors.slice(0, 50);

function validateSpec(input: unknown): VideoSpec {
  const parsed = parseVideoSpec(input);
  if (!parsed.success) {
    throw unprocessable('invalid_spec', 'VideoSpec không hợp lệ. Xem details.issues.', {
      issues: issuesOf(parsed.errors),
    });
  }
  return parsed.data;
}

function validateBrief(input: unknown): unknown {
  const parsed = ProjectBriefSchema.safeParse(input);
  if (!parsed.success) {
    throw unprocessable('invalid_brief', 'Brief không hợp lệ. Xem details.issues.', {
      issues: parsed.error.issues.slice(0, 50).map((i) => ({
        path: i.path.map(String).join('.') || '(root)',
        message: i.message,
      })),
    });
  }
  return parsed.data;
}

function parseBody<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw badRequest('invalid_body', 'Dữ liệu gửi lên không hợp lệ. Xem details.issues.', {
      issues: parsed.error.issues.slice(0, 20).map((i) => ({
        path: i.path.map(String).join('.') || '(root)',
        message: i.message,
      })),
    });
  }
  return parsed.data;
}

async function requireProject(ctx: AppContext, id: string): Promise<Project> {
  const project = await ctx.repo.getProject(id);
  if (!project) throw notFound(`dự án "${id}"`);
  return project;
}

async function unknownAssetRefs(
  ctx: AppContext,
  projectId: string,
  spec: VideoSpec,
): Promise<string[]> {
  const ids = collectAssetRefs(spec);
  const found = await ctx.repo.getAssetsByIds(projectId, ids);
  return [...new Set(ids)].filter((id) => !found.has(id));
}

const projectView = (p: Project) => ({
  id: p.id,
  name: p.name,
  spec: p.spec,
  brief: p.brief,
  createdAt: p.createdAt,
  updatedAt: p.updatedAt,
});

async function assetView(ctx: AppContext, a: Asset) {
  return {
    id: a.id,
    projectId: a.projectId,
    kind: a.kind,
    name: a.name,
    contentType: a.contentType,
    sizeBytes: a.sizeBytes,
    createdAt: a.createdAt,
    /** What to write in `spec.assets[].url`: stable, resolved to a signed URL when a render starts. */
    specUrl: assetRef(a.id),
    /** Temporary signed URL (1 hour) to look at the file. */
    previewUrl: await ctx.signer.assetUrl(a, DOWNLOAD_URL_TTL_SEC),
  };
}

async function renderView(ctx: AppContext, r: Render) {
  const outputs: Record<string, unknown> = {};
  if (r.state === 'done') {
    for (const [name, file] of Object.entries(FILES)) {
      const key = file.key(r);
      if (!key) continue;
      const head = await ctx.env.BUCKET.head(key);
      if (!head) continue;
      outputs[file.field] = {
        name,
        sizeBytes: head.size,
        contentType: file.type,
        url: await ctx.signer.renderFileUrl(r.id, name, DOWNLOAD_URL_TTL_SEC),
      };
    }
  } else if (r.srtKey && r.voicedSpec !== null) {
    // subtitles exist as soon as the voice-over is done
    const head = await ctx.env.BUCKET.head(r.srtKey);
    if (head) {
      outputs['srt'] = {
        name: 'subtitles.srt',
        sizeBytes: head.size,
        contentType: FILES['subtitles.srt']?.type,
        url: await ctx.signer.renderFileUrl(r.id, 'subtitles.srt', DOWNLOAD_URL_TTL_SEC),
      };
    }
  }
  return {
    id: r.id,
    projectId: r.projectId,
    state: r.state,
    progress: Math.round(r.progress * 1000) / 1000,
    stage: r.stage,
    backend: r.backend,
    quality: r.quality,
    voiceover: r.voiceover,
    cancelRequested: r.cancelRequested,
    outputs,
    info: r.info,
    lambda: r.lambdaRenderId ? { renderId: r.lambdaRenderId, bucket: r.lambdaBucket } : null,
    error: r.error ? { code: r.errorCode, message: r.error } : null,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    startedAt: r.startedAt,
    finishedAt: r.finishedAt,
  };
}

// ------------------------------------------------------------------ handlers

const CreateProjectBody = z.strictObject({
  name: z.string().trim().min(1).max(200),
  id: z.string().regex(SLUG_RE, 'Chỉ gồm a-z, 0-9 và dấu gạch ngang (tối đa 64 ký tự)').optional(),
  spec: z.unknown().optional(),
  brief: z.unknown().optional(),
});

async function createProject({ request, ctx }: RouteRequest): Promise<Response> {
  const body = parseBody(CreateProjectBody, await readJson(request, ctx.config.maxJsonBytes));
  // a project without a spec starts from the bundled example (the editor needs something to show)
  const spec = validateSpec(
    body.spec ?? { ...exampleSpec, meta: { ...exampleSpec.meta, title: body.name } },
  );
  const brief = body.brief === undefined || body.brief === null ? null : validateBrief(body.brief);
  let id = body.id;
  if (id) {
    if (await ctx.repo.projectExists(id)) {
      throw new ApiError(409, 'project_exists', `Dự án "${id}" đã tồn tại.`);
    }
  } else {
    const base = slugify(body.name);
    id = (await ctx.repo.projectExists(base)) ? `${base}-${randomSlugSuffix()}` : base;
  }
  try {
    const project = await ctx.repo.createProject({ id, name: body.name, spec, brief });
    const warnings = (await unknownAssetRefs(ctx, id, spec)).map(
      (a) => `asset:${a} chưa được tải lên`,
    );
    return json({ project: projectView(project), warnings }, { status: 201 });
  } catch (error) {
    if (/UNIQUE|constraint/i.test(String(error))) {
      throw new ApiError(409, 'project_exists', `Dự án "${id}" đã tồn tại.`);
    }
    throw error;
  }
}

async function listProjects({ url, ctx }: RouteRequest): Promise<Response> {
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') ?? 50) || 50));
  const offset = Math.max(0, Number(url.searchParams.get('offset') ?? 0) || 0);
  const projects = await ctx.repo.listProjects(limit, offset);
  const latest = await ctx.repo.latestRenders(projects.map((p) => p.id));
  return json({
    projects: projects.map((p) => ({ ...p, lastRender: latest.get(p.id) ?? null })),
    limit,
    offset,
  });
}

async function getProject({ params, ctx }: RouteRequest): Promise<Response> {
  const project = await requireProject(ctx, paramId(params['id'], 'dự án'));
  const assets = await ctx.repo.listAssets(project.id);
  return json({
    project: projectView(project),
    assets: await Promise.all(assets.map((a) => assetView(ctx, a))),
  });
}

const UpdateProjectBody = z.strictObject({
  name: z.string().trim().min(1).max(200).optional(),
  spec: z.unknown().optional(),
  brief: z.unknown().optional(),
});

async function updateProject({ request, params, ctx }: RouteRequest): Promise<Response> {
  const id = paramId(params['id'], 'dự án');
  const body = parseBody(UpdateProjectBody, await readJson(request, ctx.config.maxJsonBytes));
  await requireProject(ctx, id);
  const patch: { name?: string; spec?: unknown; brief?: unknown | null } = {};
  if (body.name !== undefined) patch.name = body.name;
  let spec: VideoSpec | undefined;
  if (body.spec !== undefined) {
    spec = validateSpec(body.spec);
    patch.spec = spec;
  }
  if (body.brief !== undefined)
    patch.brief = body.brief === null ? null : validateBrief(body.brief);
  const project = await ctx.repo.updateProject(id, patch);
  if (!project) throw notFound(`dự án "${id}"`);
  const warnings = spec
    ? (await unknownAssetRefs(ctx, id, spec)).map((a) => `asset:${a} chưa được tải lên`)
    : [];
  return json({ project: projectView(project), warnings });
}

const ALLOWED_TYPE = /^(image|audio)\/[a-z0-9][a-z0-9.+-]{0,60}$/;
const IMAGE_KINDS = new Set<AssetKind>(['image', 'logo', 'floorplan']);

function safeName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const base = raw.split(/[\\/]/).pop() ?? '';
  const clean = base
    .replace(/[^\p{L}\p{N}._ -]+/gu, '_')
    .slice(0, 120)
    .trim();
  return clean === '' ? null : clean;
}

async function uploadAsset({ request, url, params, ctx }: RouteRequest): Promise<Response> {
  const projectId = paramId(params['id'], 'dự án');
  await requireProject(ctx, projectId);
  const max = ctx.config.maxUploadBytes;

  const declared = request.headers.get('content-length');
  if (declared === null) {
    throw new ApiError(411, 'length_required', 'Cần header Content-Length khi tải file lên.');
  }
  const length = Number(declared);
  const rawType = request.headers.get('content-type') ?? '';
  const isMultipart = /^multipart\/form-data/i.test(rawType);
  // multipart adds boundary overhead around the file
  if (!Number.isFinite(length) || length < 0 || length > max + (isMultipart ? 64 * 1024 : 0)) {
    throw tooLarge(max);
  }

  let stream: ReadableStream<Uint8Array> | null;
  let contentType: string;
  let name: string | null;
  let size: number;
  let kindInput: string | null;
  if (isMultipart) {
    const form = await request.formData().catch(() => {
      throw badRequest('invalid_multipart', 'Không đọc được multipart/form-data.');
    });
    const file = form.get('file');
    if (!(file instanceof File)) {
      throw badRequest('missing_file', 'Thiếu trường "file" trong multipart/form-data.');
    }
    contentType = file.type.split(';')[0]?.trim().toLowerCase() ?? '';
    name = safeName(file.name);
    size = file.size;
    kindInput =
      typeof form.get('kind') === 'string'
        ? (form.get('kind') as string)
        : url.searchParams.get('kind');
    stream = file.stream() as ReadableStream<Uint8Array>;
  } else {
    contentType = rawType.split(';')[0]?.trim().toLowerCase() ?? '';
    name = safeName(url.searchParams.get('name'));
    size = length;
    kindInput = url.searchParams.get('kind');
    stream = request.body;
  }
  if (!ALLOWED_TYPE.test(contentType)) {
    throw unsupportedMedia(
      'Chỉ nhận file ảnh (image/*) hoặc âm thanh (audio/*). Đặt Content-Type đúng.',
    );
  }
  if (size === 0 || !stream) throw badRequest('empty_file', 'File rỗng.');
  if (size > max) throw tooLarge(max);

  let kind: AssetKind;
  if (contentType.startsWith('audio/')) {
    kind = 'audio';
  } else {
    kind = (kindInput ?? 'image') as AssetKind;
    if (!IMAGE_KINDS.has(kind)) {
      throw badRequest('invalid_kind', 'kind của ảnh phải là image, logo hoặc floorplan.');
    }
  }

  const id = newAssetId();
  const r2Key = `projects/${projectId}/assets/${id}`;
  const stored = await ctx.env.BUCKET.put(r2Key, stream, { httpMetadata: { contentType } });
  if (stored.size !== size) {
    await ctx.env.BUCKET.delete(r2Key);
    throw badRequest('length_mismatch', 'Dung lượng nhận được không khớp Content-Length.');
  }
  try {
    const asset = await ctx.repo.createAsset({
      id,
      projectId,
      kind,
      source: 'upload',
      name,
      r2Key,
      contentType,
      sizeBytes: stored.size,
    });
    return json(
      { asset: await assetView(ctx, asset), specAsset: { id, kind, url: assetRef(id) } },
      { status: 201 },
    );
  } catch (error) {
    await ctx.env.BUCKET.delete(r2Key);
    throw error;
  }
}

async function getAsset({ request, params, ctx }: RouteRequest): Promise<Response> {
  const asset = await ctx.repo.getAsset(paramId(params['id'], 'tài nguyên'));
  if (!asset) throw notFound('tài nguyên');
  const response = await serveR2Object(request, ctx.env.BUCKET, asset.r2Key, {
    contentType: asset.contentType,
    ...(asset.name ? { fileName: asset.name } : {}),
  });
  if (!response) throw notFound('nội dung tài nguyên');
  return response;
}

const CreateRenderBody = z.strictObject({
  voiceover: z.boolean().optional(),
  voiceProvider: z.enum(['piper', 'fptai']).optional(),
  voice: z.string().trim().min(1).max(100).optional(),
  voiceSpeed: z.number().int().min(-3).max(3).optional(),
  quality: z.enum(['preview720', 'full']).optional(),
  backend: z.enum(['lambda', 'local']).optional(),
});

async function createRender({ request, params, ctx }: RouteRequest): Promise<Response> {
  const projectId = paramId(params['id'], 'dự án');
  const raw =
    request.headers.get('content-length') === '0'
      ? {}
      : await readJson(request, ctx.config.maxJsonBytes);
  const body = parseBody(CreateRenderBody, raw);
  const project = await requireProject(ctx, projectId);
  const spec = validateSpec(project.spec);

  const voiceover = body.voiceover ?? true;
  if (body.voiceSpeed !== undefined && body.voiceProvider !== 'fptai') {
    throw unprocessable('invalid_voice', 'voiceSpeed chỉ dùng được với voiceProvider "fptai".');
  }
  const backendId = body.backend ?? ctx.config.defaultBackend;
  ctx.backends.render(backendId); // throws backend_unavailable (400) naming the missing variables
  if (voiceover && hasNarration(spec) && !ctx.backends.tts) {
    throw new ApiError(
      400,
      'tts_unavailable',
      'Chưa cấu hình dịch vụ giọng đọc (TTS_URL, TTS_SECRET). Gửi voiceover:false hoặc xem README.',
    );
  }
  const missing = await unknownAssetRefs(ctx, projectId, spec);
  if (missing.length > 0) {
    throw unprocessable(
      'missing_asset',
      `Spec tham chiếu tài nguyên chưa tải lên: ${missing.join(', ')}.`,
      { missing },
    );
  }
  const active = await ctx.repo.countActiveRenders();
  if (active >= ctx.config.maxActiveRenders) {
    throw tooManyRequests(
      `Đang có ${active} lượt render chạy (tối đa ${ctx.config.maxActiveRenders}). Thử lại sau.`,
    );
  }

  const id = newRenderId();
  await ctx.repo.createRender({
    id,
    projectId,
    backend: backendId,
    quality: body.quality ?? 'preview720',
    voiceover,
    voiceProvider: body.voiceProvider ?? null,
    voice: body.voice ?? null,
    voiceSpeed: body.voiceSpeed ?? null,
    spec,
    deadlineAt: ctx.now() + ctx.config.renderTimeoutMs,
  });
  try {
    await ctx.env.RENDER_QUEUE.send({ renderId: id, tick: 0, attempt: 0 });
  } catch (error) {
    await ctx.repo.markFailed(id, 'enqueue_failed', 'Không đưa được job vào hàng đợi.');
    throw error;
  }
  return json(
    {
      renderId: id,
      state: 'queued',
      statusUrl: `${ctx.config.publicBaseUrl}/renders/${id}`,
    },
    { status: 202, headers: { location: `/renders/${id}` } },
  );
}

async function listRenders({ url, params, ctx }: RouteRequest): Promise<Response> {
  const projectId = paramId(params['id'], 'dự án');
  await requireProject(ctx, projectId);
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') ?? 20) || 20));
  const renders = await ctx.repo.listRenders(projectId, limit);
  return json({ renders: await Promise.all(renders.map((r) => renderView(ctx, r))) });
}

async function getRender({ params, ctx }: RouteRequest): Promise<Response> {
  const render = await ctx.repo.getRender(paramId(params['id'], 'lượt render'));
  if (!render) throw notFound('lượt render');
  return json({ render: await renderView(ctx, render) });
}

async function cancelRender({ params, ctx }: RouteRequest): Promise<Response> {
  const id = paramId(params['id'], 'lượt render');
  const render = await ctx.repo.getRender(id);
  if (!render) throw notFound('lượt render');
  if (isTerminal(render.state)) {
    throw new ApiError(409, 'already_finished', `Lượt render đã kết thúc (${render.state}).`);
  }
  let updated = await ctx.repo.requestCancel(id);
  // nothing started yet: nothing to stop on a backend, cancel right away
  if (updated && updated.backendHandle === null && updated.state === 'queued') {
    await ctx.repo.markCancelled(id);
    updated = await ctx.repo.getRender(id);
  }
  return json({ render: await renderView(ctx, updated ?? render) }, { status: 202 });
}

async function getRenderFile({ request, params, ctx }: RouteRequest): Promise<Response> {
  const id = paramId(params['id'], 'lượt render');
  const file = FILES[params['name'] ?? ''];
  if (!file) throw notFound('file');
  const render = await ctx.repo.getRender(id);
  if (!render) throw notFound('lượt render');
  const key = file.key(render);
  const available = render.state === 'done' || (file.field === 'srt' && render.srtKey !== null);
  if (!key || !available) throw notFound('file (chưa render xong)');
  const response = await serveR2Object(request, ctx.env.BUCKET, key, {
    contentType: file.type,
    fileName: params['name'] ?? 'file',
    cacheControl: 'private, max-age=3600',
  });
  if (!response) throw notFound('file');
  return response;
}

async function health({ request, ctx }: RouteRequest): Promise<Response> {
  const base = { ok: true, service: 'geovideo-api', time: new Date(ctx.now()).toISOString() };
  // details only for callers that hold the key (no configuration leaks to the public)
  if (await hasValidApiKey(request, ctx.env).catch(() => false)) {
    return json({
      ...base,
      renderBackends: ctx.backends.available(),
      defaultBackend: ctx.config.defaultBackend,
      tts: ctx.backends.tts !== null,
      assetUrlMode: ctx.config.assetUrlMode,
    });
  }
  return json(base);
}

// ------------------------------------------------------------------ geo proxies

export const SERVICE_NAME = 'geovideo-api';
export const SERVICE_VERSION = '0.1.0';
export const DOCS_URL = 'https://github.com/phamthanhloc92vn/GEO-VIDEO-MAPS#readme';

async function root({ ctx }: RouteRequest): Promise<Response> {
  const base = ctx.config.publicBaseUrl;
  return json({
    name: SERVICE_NAME,
    version: SERVICE_VERSION,
    description:
      'API tạo video bản đồ bất động sản (GeoVideo Maps). Cần khoá API (Bearer) để dùng.',
    links: { health: `${base}/health`, docs: DOCS_URL },
  });
}

function parseNear(raw: string | null): [number, number] | undefined {
  if (raw === null || raw.trim() === '') return undefined;
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(raw);
  const lng = m ? Number(m[1]) : NaN;
  const lat = m ? Number(m[2]) : NaN;
  if (!(lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90)) {
    throw badRequest('invalid_near', 'near phải có dạng "kinh độ,vĩ độ", ví dụ 106.7655,10.8467.');
  }
  return [lng, lat];
}

async function geoSearch({ url, ctx }: RouteRequest): Promise<Response> {
  const q = (url.searchParams.get('q') ?? '').trim().replace(/\s+/g, ' ');
  if (q.length < 2 || q.length > 200) {
    throw badRequest('invalid_query', 'q (địa chỉ cần tìm) phải dài 2 đến 200 ký tự.');
  }
  const near = parseNear(url.searchParams.get('near'));
  const radiusRaw = url.searchParams.get('radiusKm');
  let radiusKm: number | undefined;
  if (radiusRaw !== null && radiusRaw !== '') {
    radiusKm = Number(radiusRaw);
    if (!Number.isFinite(radiusKm) || radiusKm < 0.1 || radiusKm > 200) {
      throw badRequest('invalid_radius', 'radiusKm phải nằm trong khoảng 0,1 đến 200.');
    }
  }
  try {
    const results = await searchPlaces(ctx.geo, {
      q,
      ...(near ? { near } : {}),
      ...(radiusKm !== undefined ? { radiusKm } : {}),
    });
    return json({ query: q, results }, { headers: { 'cache-control': 'private, max-age=300' } });
  } catch (error) {
    if (error instanceof GeocodeError) {
      throw new ApiError(
        502,
        'geocode_unavailable',
        'Dịch vụ tìm địa chỉ (OpenStreetMap Nominatim) đang không trả lời. Thử lại sau ít phút.',
      );
    }
    throw error;
  }
}

function withoutRoute<T extends { route?: unknown }>(dest: T): Omit<T, 'route'> {
  const copy = { ...dest };
  delete copy.route;
  return copy;
}

/** Public OSRM demo server asks for politeness: cap the work of one call. */
const MAX_ROUTES_PER_CALL = 10;

const RoutesBody = z.strictObject({
  spec: z.unknown(),
  /** Recompute routes (and minutes) even when the destinations already have them. */
  force: z.boolean().optional(),
  /** Only this connectivity scene. */
  sceneId: z.string().min(1).max(100).optional(),
});

async function geoRoutes({ request, ctx }: RouteRequest): Promise<Response> {
  const body = parseBody(RoutesBody, await readJson(request, ctx.config.maxJsonBytes));
  const input = validateSpec(body.spec);
  const targets = (scene: VideoSpec['scenes'][number]) =>
    scene.type === 'connectivity' && (!body.sceneId || scene.id === body.sceneId);
  if (body.sceneId && !input.scenes.some((s) => s.id === body.sceneId && targets(s))) {
    throw unprocessable('scene_not_found', `Không có scene kết nối "${body.sceneId}".`);
  }
  // force: forget the baked routes of the target scenes so that resolveRoutes fetches them again
  const prepared: VideoSpec = body.force
    ? {
        ...input,
        scenes: input.scenes.map((s) =>
          s.type === 'connectivity' && targets(s)
            ? { ...s, destinations: s.destinations.map((d) => withoutRoute(d)) }
            : s,
        ),
      }
    : input;
  const pending = prepared.scenes.reduce(
    (n, s) =>
      s.type === 'connectivity' && targets(s)
        ? n + s.destinations.filter((d) => !d.route).length
        : n,
    0,
  );
  if (pending > MAX_ROUTES_PER_CALL) {
    throw unprocessable(
      'too_many_routes',
      `Mỗi lần chỉ lấy tối đa ${MAX_ROUTES_PER_CALL} đường đi (đang cần ${pending}). Chọn từng scene.`,
    );
  }
  const only = body.sceneId;
  const result = await resolveRoutes(
    { scenes: prepared.scenes.filter((s) => s.type === 'connectivity' && targets(s)) },
    { fetch: politeFetch(ctx.geo, osrmLimiter, false) },
  );
  const minutes = new Map(result.details.map((d) => [`${d.sceneId}#${d.destinationIndex}`, d]));
  const resolvedScenes = new Map(result.spec.scenes.map((s) => [s.id, s]));
  const scenes = prepared.scenes.map((scene) => {
    const done = resolvedScenes.get(scene.id);
    if (
      scene.type !== 'connectivity' ||
      done?.type !== 'connectivity' ||
      (only && scene.id !== only)
    ) {
      return scene;
    }
    return {
      ...scene,
      destinations: done.destinations.map((dest, i) => {
        const d = minutes.get(`${scene.id}#${i}`);
        // fresh minutes only where none were typed (force replaces them)
        return d && (body.force || dest.travelMinutes === undefined)
          ? { ...dest, travelMinutes: d.travelMinutes }
          : dest;
      }),
    };
  });
  const spec = validateSpec({ ...prepared, scenes });
  return json({
    spec,
    resolved: result.resolved,
    skipped: result.skipped,
    warnings: result.warnings,
    details: result.details,
  });
}

// ------------------------------------------------------------------ table

const ROUTES: Route[] = [
  { method: 'GET', pattern: /^\/$/, auth: 'none', handler: root },
  { method: 'GET', pattern: /^\/geo\/search$/, auth: 'bearer', handler: geoSearch },
  { method: 'POST', pattern: /^\/geo\/routes$/, auth: 'bearer', handler: geoRoutes },
  { method: 'GET', pattern: /^\/health$/, auth: 'none', handler: health },
  { method: 'POST', pattern: /^\/projects$/, auth: 'bearer', handler: createProject },
  { method: 'GET', pattern: /^\/projects$/, auth: 'bearer', handler: listProjects },
  { method: 'GET', pattern: /^\/projects\/(?<id>[^/]+)$/, auth: 'bearer', handler: getProject },
  { method: 'PUT', pattern: /^\/projects\/(?<id>[^/]+)$/, auth: 'bearer', handler: updateProject },
  {
    method: 'POST',
    pattern: /^\/projects\/(?<id>[^/]+)\/assets$/,
    auth: 'bearer',
    handler: uploadAsset,
  },
  {
    method: 'POST',
    pattern: /^\/projects\/(?<id>[^/]+)\/renders$/,
    auth: 'bearer',
    handler: createRender,
  },
  {
    method: 'GET',
    pattern: /^\/projects\/(?<id>[^/]+)\/renders$/,
    auth: 'bearer',
    handler: listRenders,
  },
  {
    method: 'GET',
    pattern: /^\/assets\/(?<id>[^/]+)(?:\/[^/]*)?$/,
    auth: 'signed',
    handler: getAsset,
  },
  { method: 'GET', pattern: /^\/renders\/(?<id>[^/]+)$/, auth: 'bearer', handler: getRender },
  {
    method: 'POST',
    pattern: /^\/renders\/(?<id>[^/]+)\/cancel$/,
    auth: 'bearer',
    handler: cancelRender,
  },
  {
    method: 'GET',
    pattern: /^\/renders\/(?<id>[^/]+)\/files\/(?<name>[^/]+)$/,
    auth: 'signed',
    handler: getRenderFile,
  },
];

/** HEAD is served by the GET handlers (bodies are dropped by the handlers that support it). */
const methodOf = (m: string) => (m === 'HEAD' ? 'GET' : m);

export interface RouteMatch {
  route: Route;
  params: Record<string, string>;
}

export function matchRoute(
  method: string,
  pathname: string,
): RouteMatch | { allow: string[] } | null {
  const allow = new Set<string>();
  for (const route of ROUTES) {
    const m = route.pattern.exec(pathname);
    if (!m) continue;
    if (route.method === methodOf(method)) {
      const params: Record<string, string> = {};
      for (const [k, v] of Object.entries(m.groups ?? {})) {
        try {
          params[k] = decodeURIComponent(v);
        } catch {
          return null;
        }
      }
      return { route, params };
    }
    allow.add(route.method);
  }
  return allow.size > 0 ? { allow: [...allow] } : null;
}

/** Checks the route's auth mode; returns true when the request was authorized by a signed URL. */
export async function authorize(route: Route, rr: RouteRequest): Promise<boolean> {
  const { request, url, params, ctx } = rr;
  if (route.auth === 'none') return false;
  if (route.auth === 'bearer') {
    await requireApiKey(request, ctx.env);
    return false;
  }
  // signed: a Bearer key wins, otherwise the URL must carry a valid, unexpired signature
  if (request.headers.has('authorization')) {
    await requireApiKey(request, ctx.env);
    return false;
  }
  const isAsset = url.pathname.startsWith('/assets/');
  const scope = isAsset ? 'asset' : 'render-file';
  const subject = isAsset ? (params['id'] ?? '') : `${params['id']}/${params['name']}`;
  const check = await verifyToken(
    signingSecret(ctx.env),
    scope,
    subject,
    url.searchParams,
    ctx.nowSec(),
  );
  if (check === 'ok') return true;
  if (check === 'missing') throw unauthorized();
  throw forbidden(
    check === 'expired'
      ? 'Liên kết đã hết hạn. Lấy liên kết mới từ API.'
      : 'Chữ ký liên kết không hợp lệ.',
  );
}
