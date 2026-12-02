import { PermanentError, RetryableError } from '../errors.js';
import type { RenderInfo } from '../models.js';
import type {
  BackendHandle,
  BackendProgress,
  RenderBackend,
  RenderJob,
  StartedRender,
} from './types.js';

/** The subset of `@remotion/lambda/client` the adapter uses (injectable for tests). */
export interface RemotionLambdaClient {
  renderMediaOnLambda(
    input: Record<string, unknown>,
  ): Promise<{ renderId: string; bucketName: string }>;
  getRenderProgress(input: Record<string, unknown>): Promise<{
    done: boolean;
    overallProgress: number;
    fatalErrorEncountered: boolean;
    errors: { message?: string; name?: string; isFatal?: boolean }[];
    outputSizeInBytes: number | null;
    outKey: string | null;
    outBucket: string | null;
    timeToFinish?: number | null;
  }>;
  cancelRenderOnLambda(input: Record<string, unknown>): Promise<void>;
}

export interface LambdaBackendConfig {
  /** AWS region of the Remotion function and site, e.g. "ap-southeast-1". */
  region: string;
  functionName: string;
  /** URL of the deployed Remotion site (`npx remotion lambda sites create`). */
  serveUrl: string;
  composition: string;
  /** R2 (S3 API) the output is written to. */
  r2: { endpoint: string; bucketName: string; accessKeyId: string; secretAccessKey: string };
  /** Remotion Company License key (optional, see README). */
  licenseKey?: string | undefined;
  framesPerLambda?: number | undefined;
  /** AWS credentials; Remotion reads them from process.env (REMOTION_AWS_ACCESS_KEY_ID / _SECRET_ACCESS_KEY). */
  aws?: { accessKeyId: string; secretAccessKey: string } | undefined;
  /** Emulator only: Lambda API endpoint (AWS_ENDPOINT_URL_LAMBDA). */
  lambdaEndpoint?: string | undefined;
}

const R2_REGION = 'auto';
/** Map scenes wait for tiles, fonts and images (delayRender): same 90 s as the local render worker. */
const DELAY_RENDER_TIMEOUT_MS = 90_000;
const DEFAULT_CRF = 23;

/** Loads the Remotion client on first use (2.7 MB bundle: not parsed for requests that never render). */
export async function loadRemotionLambdaClient(): Promise<RemotionLambdaClient> {
  const mod = await import('@remotion/lambda/client');
  return mod as unknown as RemotionLambdaClient;
}

function setProcessEnv(config: LambdaBackendConfig): void {
  if (typeof process === 'undefined' || !process.env) return;
  if (config.aws) {
    process.env['REMOTION_AWS_ACCESS_KEY_ID'] ??= config.aws.accessKeyId;
    process.env['REMOTION_AWS_SECRET_ACCESS_KEY'] ??= config.aws.secretAccessKey;
  }
  if (config.lambdaEndpoint) process.env['AWS_ENDPOINT_URL_LAMBDA'] ??= config.lambdaEndpoint;
}

const TRANSIENT =
  /Throttl|TooManyRequests|Rate exceeded|ECONNRESET|ETIMEDOUT|ENOTFOUND|fetch failed|timed out|timeout|5\d\d|ServiceUnavailable|InternalFailure|Network/i;
const PERMANENT =
  /AccessDenied|UnrecognizedClient|InvalidSignature|ResourceNotFound|InvalidParameter|not authorized|Cannot find|version mismatch|Unsupported|Invalid/i;

/** Maps an SDK / Remotion error to the machine's retry policy. */
export function classifyLambdaError(error: unknown, action: string): Error {
  const message = error instanceof Error ? error.message : String(error);
  const name = error instanceof Error ? error.name : '';
  const text = `${name} ${message}`;
  if (PERMANENT.test(text) && !TRANSIENT.test(text)) {
    return new PermanentError(
      `Remotion Lambda ${action} bị từ chối: ${message}`,
      'lambda_rejected',
      {
        cause: error,
      },
    );
  }
  return new RetryableError(`Remotion Lambda ${action} lỗi tạm thời: ${message}`, 'lambda_error', {
    cause: error,
  });
}

/**
 * Remotion Lambda backend. The MP4 is written straight into R2 by the Lambda (`outName.bucketName`
 * + `s3OutputProvider`, privacy `no-acl` because R2 has no ACLs); the Worker only starts the render
 * and polls `getRenderProgress` (which needs the same `s3OutputProvider` to find the output).
 */
export function createLambdaBackend(
  config: LambdaBackendConfig,
  getClient: () => Promise<RemotionLambdaClient> = loadRemotionLambdaClient,
): RenderBackend {
  const s3OutputProvider = () => ({
    endpoint: config.r2.endpoint,
    accessKeyId: config.r2.accessKeyId,
    secretAccessKey: config.r2.secretAccessKey,
    region: R2_REGION,
  });
  return {
    id: 'lambda',

    async start(job: RenderJob): Promise<StartedRender> {
      setProcessEnv(config);
      const client = await getClient();
      let out: { renderId: string; bucketName: string };
      try {
        out = await client.renderMediaOnLambda({
          region: config.region,
          functionName: config.functionName,
          serveUrl: config.serveUrl,
          composition: config.composition,
          codec: 'h264',
          crf: DEFAULT_CRF,
          imageFormat: 'jpeg',
          inputProps: { spec: job.spec },
          // WebGL (MapLibre) in Lambda's Chrome: swangle (software ANGLE) is the only option there.
          chromiumOptions: { gl: 'swangle' },
          // R2 has no ACLs: Remotion must not send x-amz-acl.
          privacy: 'no-acl',
          outName: {
            bucketName: config.r2.bucketName,
            key: job.outputKey,
            s3OutputProvider: s3OutputProvider(),
          },
          // a retried start (queue redelivery) must overwrite the same key, not fail
          overwrite: true,
          enableCancellation: true,
          timeoutInMilliseconds: DELAY_RENDER_TIMEOUT_MS,
          ...(config.framesPerLambda ? { framesPerLambda: config.framesPerLambda } : {}),
          ...(config.licenseKey ? { licenseKey: config.licenseKey } : {}),
        });
      } catch (error) {
        throw classifyLambdaError(error, 'renderMediaOnLambda');
      }
      return {
        handle: {
          kind: 'lambda',
          renderId: out.renderId,
          bucketName: out.bucketName,
          outputKey: job.outputKey,
        },
        lambdaRenderId: out.renderId,
        lambdaBucket: out.bucketName,
      };
    },

    async progress(handle: BackendHandle): Promise<BackendProgress> {
      setProcessEnv(config);
      const client = await getClient();
      let p: Awaited<ReturnType<RemotionLambdaClient['getRenderProgress']>>;
      try {
        p = await client.getRenderProgress({
          renderId: String(handle['renderId']),
          bucketName: String(handle['bucketName']),
          functionName: config.functionName,
          region: config.region,
          s3OutputProvider: s3OutputProvider(),
        });
      } catch (error) {
        throw classifyLambdaError(error, 'getRenderProgress');
      }
      if (p.fatalErrorEncountered) {
        const first = p.errors.find((e) => e.isFatal) ?? p.errors[0];
        return {
          done: false,
          progress: p.overallProgress,
          error: {
            message: first?.message ?? 'Remotion Lambda báo lỗi nghiêm trọng khi render.',
            code: 'lambda_render_failed',
            retryable: false,
          },
        };
      }
      if (p.done) {
        const info: RenderInfo = {};
        if (p.outputSizeInBytes !== null) info.sizeBytes = p.outputSizeInBytes;
        return { done: true, progress: 1, stage: 'Hoàn thành', info };
      }
      return {
        done: false,
        progress: Math.max(0, Math.min(1, p.overallProgress)),
        stage: 'Đang dựng video trên Remotion Lambda',
      };
    },

    async cancel(handle: BackendHandle): Promise<void> {
      setProcessEnv(config);
      const client = await getClient();
      await client.cancelRenderOnLambda({
        region: config.region,
        bucketName: String(handle['bucketName']),
        renderId: String(handle['renderId']),
      });
    },
  };
}
