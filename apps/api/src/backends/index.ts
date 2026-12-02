import type { Config, Env, RenderBackendId } from '../env.js';
import { ApiError } from '../errors.js';
import { createLambdaBackend } from './lambda.js';
import { createLocalBackend } from './local.js';
import { createHttpTtsBackend } from './tts.js';
import type { RenderBackend, TtsBackend } from './types.js';

export * from './types.js';

export interface Backends {
  /** Returns the backend or throws a configuration error naming the missing variables. */
  render(id: RenderBackendId): RenderBackend;
  /** Null when the TTS function is not configured. */
  tts: TtsBackend | null;
  /** Backends that have all the variables they need. */
  available(): RenderBackendId[];
}

const missing = (env: Env, names: (keyof Env)[]): string[] =>
  names.filter((n) => !env[n]).map(String);

const LAMBDA_VARS: (keyof Env)[] = [
  'REMOTION_REGION',
  'REMOTION_FUNCTION_NAME',
  'REMOTION_SERVE_URL',
  'REMOTION_AWS_ACCESS_KEY_ID',
  'REMOTION_AWS_SECRET_ACCESS_KEY',
  'R2_ENDPOINT',
  'R2_BUCKET_NAME',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
];
const LOCAL_VARS: (keyof Env)[] = ['LOCAL_RENDER_URL', 'LOCAL_RENDER_SECRET'];

/** Builds the backends from the environment (lazily: nothing is constructed for requests that do not render). */
export function createBackends(env: Env, _config: Config, fetchImpl?: typeof fetch): Backends {
  const cache = new Map<RenderBackendId, RenderBackend>();
  const available = (): RenderBackendId[] => {
    const out: RenderBackendId[] = [];
    if (missing(env, LAMBDA_VARS).length === 0) out.push('lambda');
    if (missing(env, LOCAL_VARS).length === 0) out.push('local');
    return out;
  };
  return {
    available,
    render(id) {
      const hit = cache.get(id);
      if (hit) return hit;
      const need = id === 'lambda' ? LAMBDA_VARS : LOCAL_VARS;
      const lacking = missing(env, need);
      if (lacking.length > 0) {
        throw new ApiError(
          400,
          'backend_unavailable',
          `Backend render "${id}" chưa cấu hình (thiếu: ${lacking.join(', ')}).`,
          { backend: id, missing: lacking },
        );
      }
      const backend =
        id === 'lambda'
          ? createLambdaBackend({
              region: env.REMOTION_REGION as string,
              functionName: env.REMOTION_FUNCTION_NAME as string,
              serveUrl: env.REMOTION_SERVE_URL as string,
              composition: env.REMOTION_COMPOSITION || 'RealEstateVideo',
              r2: {
                endpoint: env.R2_ENDPOINT as string,
                bucketName: env.R2_BUCKET_NAME as string,
                accessKeyId: env.R2_ACCESS_KEY_ID as string,
                secretAccessKey: env.R2_SECRET_ACCESS_KEY as string,
              },
              licenseKey: env.REMOTION_LICENSE_KEY || undefined,
              framesPerLambda: env.REMOTION_FRAMES_PER_LAMBDA
                ? Number(env.REMOTION_FRAMES_PER_LAMBDA)
                : undefined,
              aws: {
                accessKeyId: env.REMOTION_AWS_ACCESS_KEY_ID as string,
                secretAccessKey: env.REMOTION_AWS_SECRET_ACCESS_KEY as string,
              },
              lambdaEndpoint: env.AWS_ENDPOINT_URL_LAMBDA || undefined,
            })
          : createLocalBackend({
              baseUrl: env.LOCAL_RENDER_URL as string,
              secret: env.LOCAL_RENDER_SECRET as string,
              bucket: env.BUCKET,
              ...(fetchImpl ? { fetch: fetchImpl } : {}),
            });
      cache.set(id, backend);
      return backend;
    },
    tts:
      env.TTS_URL && env.TTS_SECRET
        ? createHttpTtsBackend({
            url: env.TTS_URL,
            secret: env.TTS_SECRET,
            ...(fetchImpl ? { fetch: fetchImpl } : {}),
          })
        : null,
  };
}
