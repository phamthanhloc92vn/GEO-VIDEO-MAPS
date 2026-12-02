import { timingSafeEqual, createHash } from 'node:crypto';
import { TTS_SECRET_HEADER } from '@geovideo/cloud-contract';
import type { TtsResponse } from '@geovideo/cloud-contract';
import { runTts, toTtsError, TtsError } from './core.js';
import type { TtsDeps } from './core.js';
import { createS3Uploader } from './store.js';

export interface HttpResult {
  status: number;
  body: unknown;
}

const sha = (s: string) => createHash('sha256').update(s).digest();

/** Constant-time check of the shared secret (both sides hashed so lengths do not leak). */
export function secretMatches(given: string | undefined, expected: string): boolean {
  if (!given || expected.length < 16) return false;
  return timingSafeEqual(sha(given), sha(expected));
}

/**
 * Transport-independent HTTP behaviour: POST + shared-secret header + JSON body. Used by the Lambda
 * Function URL handler and by the local server, so both behave identically.
 */
export async function handleHttp(
  input: { method: string; headers: Record<string, string | undefined>; body: string },
  deps: TtsDeps,
  secret: string,
): Promise<HttpResult> {
  const respondError = (e: TtsError): HttpResult => ({
    status: e.status,
    body: { error: { code: e.code, message: e.message, retryable: e.retryable } },
  });
  if (input.method !== 'POST') {
    return respondError(new TtsError(405, 'method_not_allowed', 'Chỉ nhận POST.'));
  }
  const headers = Object.fromEntries(
    Object.entries(input.headers).map(([k, v]) => [k.toLowerCase(), v]),
  );
  if (!secretMatches(headers[TTS_SECRET_HEADER], secret)) {
    return respondError(new TtsError(401, 'unauthorized', 'Sai hoặc thiếu x-api-key.'));
  }
  let payload: unknown;
  try {
    payload = JSON.parse(input.body) as unknown;
  } catch {
    return respondError(new TtsError(400, 'invalid_json', 'Nội dung không phải JSON.'));
  }
  try {
    const response: TtsResponse = await runTts(payload, deps);
    return { status: 200, body: response };
  } catch (error) {
    return respondError(toTtsError(error));
  }
}

/** Lambda Function URL (payload v2) event, the part we read. */
export interface FunctionUrlEvent {
  version?: string;
  headers?: Record<string, string | undefined>;
  body?: string | null;
  isBase64Encoded?: boolean;
  requestContext?: { http?: { method?: string } };
}

export interface FunctionUrlResult {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

export type Env = Record<string, string | undefined>;

/** Builds the dependencies from environment variables (see README, "TTS Lambda"). */
export function depsFromEnv(env: Env = process.env): TtsDeps {
  const r2 =
    env['R2_ENDPOINT'] &&
    env['R2_BUCKET_NAME'] &&
    env['R2_ACCESS_KEY_ID'] &&
    env['R2_SECRET_ACCESS_KEY'];
  return {
    workDir: env['TTS_WORK_DIR'] ?? '/tmp/geovideo-tts',
    piper: {
      ...(env['PIPER_PATH'] ? { piperPath: env['PIPER_PATH'] } : {}),
      ...(env['PIPER_MODEL'] ? { modelPath: env['PIPER_MODEL'] } : {}),
      ...(env['PIPER_CONFIG'] ? { configPath: env['PIPER_CONFIG'] } : {}),
      ...(env['PIPER_VOICES_DIR'] ? { voicesDir: env['PIPER_VOICES_DIR'] } : {}),
      env,
    },
    fptai: { env },
    ffmpeg: {
      ...(env['FFMPEG_PATH'] ? { ffmpegPath: env['FFMPEG_PATH'] } : {}),
      ...(env['FFPROBE_PATH'] ? { ffprobePath: env['FFPROBE_PATH'] } : {}),
    },
    uploader: r2
      ? createS3Uploader({
          endpoint: env['R2_ENDPOINT'] as string,
          bucket: env['R2_BUCKET_NAME'] as string,
          accessKeyId: env['R2_ACCESS_KEY_ID'] as string,
          secretAccessKey: env['R2_SECRET_ACCESS_KEY'] as string,
        })
      : undefined,
  };
}

/** Handler factory: Function URL events (HTTP, shared secret) or direct `Invoke` (IAM-protected). */
export function createHandler(deps: () => TtsDeps, secret: () => string) {
  return async (
    event: FunctionUrlEvent | Record<string, unknown>,
  ): Promise<FunctionUrlResult | TtsResponse> => {
    const http = (event as FunctionUrlEvent).requestContext?.http;
    if (http) {
      const e = event as FunctionUrlEvent;
      const raw = e.body ?? '';
      const body = e.isBase64Encoded ? Buffer.from(raw, 'base64').toString('utf8') : raw;
      const res = await handleHttp(
        { method: http.method ?? 'POST', headers: e.headers ?? {}, body },
        deps(),
        secret(),
      );
      return {
        statusCode: res.status,
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
        body: JSON.stringify(res.body),
      };
    }
    // direct invocation: authorization is the caller's IAM permission to invoke the function
    return runTts(event, deps());
  };
}

/** The Lambda entry point (`index.handler`). */
export const handler = createHandler(
  () => depsFromEnv(),
  () => process.env['TTS_SECRET'] ?? '',
);
