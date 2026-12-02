import type { Config } from './env.js';
import { ApiError, badRequest, tooLarge } from './errors.js';

export const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' } as const;

export function json(data: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  for (const [k, v] of Object.entries(JSON_HEADERS)) headers.set(k, v);
  headers.set('cache-control', headers.get('cache-control') ?? 'no-store');
  return new Response(JSON.stringify(data), { ...init, headers });
}

export function errorBody(error: ApiError): { error: Record<string, unknown> } {
  return {
    error: {
      code: error.code,
      message: error.message,
      ...(error.details !== undefined ? { details: error.details } : {}),
    },
  };
}

export function errorResponse(error: ApiError): Response {
  const headers: Record<string, string> = {};
  if (error.status === 401) headers['www-authenticate'] = 'Bearer realm="geovideo"';
  return json(errorBody(error), { status: error.status, headers });
}

/**
 * Reads the JSON body with a hard size limit: a declared Content-Length above the limit is refused
 * before reading, and the stream is counted while it is read (chunked bodies and wrong lengths).
 */
export async function readJson(request: Request, maxBytes: number): Promise<unknown> {
  const declared = request.headers.get('content-length');
  if (declared !== null && Number(declared) > maxBytes) throw tooLarge(maxBytes);
  const type = request.headers.get('content-type') ?? '';
  if (!/^application\/(?:[\w.+-]+\+)?json\b/i.test(type)) {
    throw new ApiError(
      415,
      'unsupported_media_type',
      'Cần header "Content-Type: application/json".',
    );
  }
  if (!request.body) throw badRequest('invalid_json', 'Thiếu nội dung JSON.');
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw tooLarge(maxBytes);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.byteLength;
  }
  const text = new TextDecoder('utf-8').decode(bytes);
  if (text.trim() === '') throw badRequest('invalid_json', 'Thiếu nội dung JSON.');
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw badRequest('invalid_json', 'Nội dung không phải JSON hợp lệ.');
  }
}

const ALLOWED_METHODS = 'GET, HEAD, POST, PUT, DELETE, OPTIONS';
const ALLOWED_HEADERS = 'Authorization, Content-Type, Range';

/**
 * CORS: only origins listed in CORS_ALLOWED_ORIGINS get headers (echoed back with `Vary: Origin`),
 * never `*`, and `Access-Control-Allow-Credentials` is never sent (auth is a Bearer header, not a
 * cookie). `publicRead` is for responses authorized by a signed URL (data anyone with the link may
 * read): they get `*` so a render browser / <video> on another origin can load them.
 */
export function corsHeaders(
  request: Request,
  config: Pick<Config, 'corsOrigins'>,
  publicRead = false,
): Record<string, string> {
  if (publicRead) {
    return {
      'access-control-allow-origin': '*',
      'access-control-expose-headers': 'Content-Length, Content-Range, Accept-Ranges',
    };
  }
  const origin = request.headers.get('origin');
  if (!origin) return {};
  const headers: Record<string, string> = { vary: 'Origin' };
  if (config.corsOrigins.includes(origin.replace(/\/+$/, ''))) {
    headers['access-control-allow-origin'] = origin;
    headers['access-control-expose-headers'] = 'Content-Length, Content-Range, Accept-Ranges';
  }
  return headers;
}

/** Answers a CORS preflight (OPTIONS): 204 for allowed origins, 403 otherwise. */
export function preflight(request: Request, config: Pick<Config, 'corsOrigins'>): Response {
  const base = corsHeaders(request, config);
  if (!base['access-control-allow-origin']) {
    return new Response(null, { status: 403, headers: base });
  }
  return new Response(null, {
    status: 204,
    headers: {
      ...base,
      'access-control-allow-methods': ALLOWED_METHODS,
      'access-control-allow-headers': ALLOWED_HEADERS,
      'access-control-max-age': '600',
    },
  });
}

export function withHeaders(response: Response, extra: Record<string, string>): Response {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(extra)) {
    if (k === 'vary') {
      headers.append('vary', v);
    } else {
      headers.set(k, v);
    }
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

// ---------------------------------------------------------------- range requests

export type ByteRange = { start: number; end: number };

/**
 * Parses a single `Range: bytes=...` header for an object of `size` bytes. Returns null when there
 * is no (usable) Range header — serve the whole object —, 'unsatisfiable' when it lies outside the
 * object (416). Multiple ranges are not supported and are answered with the whole object (allowed).
 */
export function parseRange(
  header: string | null,
  size: number,
): ByteRange | 'unsatisfiable' | null {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!m) return null;
  const [, a, b] = m;
  if (a === '' && b === '') return null;
  let start: number;
  let end: number;
  if (a === '') {
    const suffix = Number(b);
    if (suffix === 0) return 'unsatisfiable';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(a);
    end = b === '' ? size - 1 : Math.min(Number(b), size - 1);
  }
  if (start >= size || start > end) return 'unsatisfiable';
  return { start, end };
}

export interface ServeOptions {
  contentType: string;
  /** Adds `Content-Disposition: inline; filename=...`. */
  fileName?: string;
  cacheControl?: string;
  extraHeaders?: Record<string, string>;
}

/**
 * Streams an R2 object with Range (206 / 416), HEAD, ETag and If-None-Match support. Uploaded
 * content is user-controlled, so it is always served with `nosniff` and a sandboxing CSP (an SVG
 * opened directly cannot run scripts in the API origin).
 */
export async function serveR2Object(
  request: Request,
  bucket: R2Bucket,
  key: string,
  options: ServeOptions,
): Promise<Response | null> {
  const head = await bucket.head(key);
  if (!head) return null;
  const size = head.size;
  const headers = new Headers({
    'content-type': options.contentType,
    'accept-ranges': 'bytes',
    etag: head.httpEtag,
    'cache-control': options.cacheControl ?? 'private, max-age=300',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'",
    ...(options.fileName
      ? {
          'content-disposition': `inline; filename="${options.fileName.replace(/[^\w.-]+/g, '_')}"`,
        }
      : {}),
    ...options.extraHeaders,
  });
  const ifNone = request.headers.get('if-none-match');
  if (ifNone && ifNone.split(',').some((t) => t.trim() === head.httpEtag)) {
    return new Response(null, { status: 304, headers });
  }
  const range = parseRange(request.headers.get('range'), size);
  if (range === 'unsatisfiable') {
    headers.set('content-range', `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }
  const isHead = request.method === 'HEAD';
  if (range) {
    const length = range.end - range.start + 1;
    headers.set('content-range', `bytes ${range.start}-${range.end}/${size}`);
    headers.set('content-length', String(length));
    if (isHead) return new Response(null, { status: 206, headers });
    const object = await bucket.get(key, { range: { offset: range.start, length } });
    if (!object || !('body' in object)) return null;
    return new Response(object.body, { status: 206, headers });
  }
  headers.set('content-length', String(size));
  if (isHead) return new Response(null, { status: 200, headers });
  const object = await bucket.get(key);
  if (!object || !('body' in object)) return null;
  return new Response(object.body, { status: 200, headers });
}
