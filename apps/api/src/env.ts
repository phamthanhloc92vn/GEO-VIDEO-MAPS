/** Message that drives the render state machine (one live message per render, see queue/machine.ts). */
export interface RenderMessage {
  renderId: string;
  /** Must equal renders.tick, otherwise the message is stale (duplicate) and dropped. */
  tick: number;
  /** Failed attempts of the current step (the machine re-enqueues itself with a backoff). */
  attempt: number;
}

/** Bindings, variables and secrets of the Worker (see wrangler.toml and .dev.vars.example). */
export interface Env {
  DB: D1Database;
  BUCKET: R2Bucket;
  RENDER_QUEUE: Queue<RenderMessage>;

  // ---- secrets (wrangler secret put ...)
  /** Bearer token(s) accepted by the API; comma-separated to rotate keys. */
  API_KEY: string;
  /** HMAC key of the signed asset / download URLs (independent from API_KEY). */
  ASSET_SIGNING_SECRET: string;
  TTS_SECRET?: string;
  LOCAL_RENDER_SECRET?: string;
  REMOTION_AWS_ACCESS_KEY_ID?: string;
  REMOTION_AWS_SECRET_ACCESS_KEY?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  REMOTION_LICENSE_KEY?: string;

  // ---- plain variables (wrangler.toml [vars])
  /** Public origin of this Worker, no trailing slash. Used to build the URLs render backends fetch. */
  PUBLIC_BASE_URL: string;
  /** Comma-separated allowed browser origins for CORS (empty = no CORS headers at all). */
  CORS_ALLOWED_ORIGINS?: string;
  /** "signed" (default): API URLs with an HMAC token; "r2-public": R2 bucket public domain. */
  ASSET_URL_MODE?: string;
  R2_PUBLIC_BASE_URL?: string;
  MAX_UPLOAD_BYTES?: string;
  MAX_JSON_BYTES?: string;
  MAX_ACTIVE_RENDERS?: string;
  POLL_SECONDS?: string;
  RENDER_TIMEOUT_MINUTES?: string;
  /** Default backend for new renders: "lambda" | "local". */
  RENDER_BACKEND?: string;
  /** URL of the TTS function (Lambda Function URL or the local TTS server). */
  TTS_URL?: string;
  /** "s3" (the TTS Lambda uploads clips to R2) | "inline" (clips come back in the response). */
  TTS_STORE?: string;
  LOCAL_RENDER_URL?: string;
  REMOTION_REGION?: string;
  REMOTION_FUNCTION_NAME?: string;
  REMOTION_SERVE_URL?: string;
  REMOTION_COMPOSITION?: string;
  REMOTION_FRAMES_PER_LAMBDA?: string;
  R2_ENDPOINT?: string;
  R2_BUCKET_NAME?: string;
  /** Only for emulators / tests: Lambda API endpoint override (AWS_ENDPOINT_URL_LAMBDA). */
  AWS_ENDPOINT_URL_LAMBDA?: string;
}

export type RenderBackendId = 'lambda' | 'local';

export interface Config {
  publicBaseUrl: string;
  corsOrigins: string[];
  assetUrlMode: 'signed' | 'r2-public';
  r2PublicBaseUrl: string | null;
  maxUploadBytes: number;
  maxJsonBytes: number;
  maxActiveRenders: number;
  pollSeconds: number;
  renderTimeoutMs: number;
  defaultBackend: RenderBackendId;
  ttsStore: 'inline' | 's3';
  maxAttempts: number;
}

const int = (value: string | undefined, fallback: number, min: number, max: number): number => {
  if (value === undefined || value.trim() === '') return fallback;
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};

/** Reads the variables with defaults; out-of-range numbers fall back to the default. */
export function readConfig(env: Env): Config {
  const mode = env.ASSET_URL_MODE === 'r2-public' ? 'r2-public' : 'signed';
  return {
    publicBaseUrl: (env.PUBLIC_BASE_URL ?? '').replace(/\/+$/, ''),
    corsOrigins: (env.CORS_ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter((s) => s !== '' && s !== '*'),
    assetUrlMode: mode,
    r2PublicBaseUrl: env.R2_PUBLIC_BASE_URL ? env.R2_PUBLIC_BASE_URL.replace(/\/+$/, '') : null,
    maxUploadBytes: int(env.MAX_UPLOAD_BYTES, 25 * 1024 * 1024, 1024, 100 * 1024 * 1024),
    maxJsonBytes: int(env.MAX_JSON_BYTES, 1024 * 1024, 1024, 5 * 1024 * 1024),
    maxActiveRenders: int(env.MAX_ACTIVE_RENDERS, 5, 1, 100),
    pollSeconds: int(env.POLL_SECONDS, 5, 1, 300),
    renderTimeoutMs: int(env.RENDER_TIMEOUT_MINUTES, 45, 1, 600) * 60_000,
    defaultBackend: env.RENDER_BACKEND === 'local' ? 'local' : 'lambda',
    ttsStore: env.TTS_STORE === 'inline' ? 'inline' : 's3',
    maxAttempts: 5,
  };
}
