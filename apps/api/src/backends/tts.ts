import {
  TTS_SECRET_HEADER,
  TtsErrorSchema,
  TtsResponseSchema,
  type TtsRequest,
  type TtsResponse,
} from '@geovideo/cloud-contract';
import { PermanentError, RetryableError } from '../errors.js';
import type { TtsBackend } from './types.js';

export interface HttpTtsConfig {
  /** Lambda Function URL of apps/tts-lambda, or the local TTS server. */
  url: string;
  secret: string;
  fetch?: typeof fetch;
  /** Queue consumers may run for 15 minutes; FPT.AI can take minutes per scene. */
  timeoutMs?: number;
}

/**
 * Voice-over backend: POSTs the spec to the TTS function and validates its answer. The same adapter
 * serves the Lambda (`TTS_STORE=s3`) and the local server (`inline`). FPT.AI goes through here too,
 * because loudness normalization needs ffmpeg, which workerd does not have (see README).
 */
export function createHttpTtsBackend(config: HttpTtsConfig): TtsBackend {
  const doFetch = config.fetch ?? fetch;
  return {
    async synthesize(request: TtsRequest): Promise<TtsResponse> {
      let res: Response;
      try {
        res = await doFetch(config.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', [TTS_SECRET_HEADER]: config.secret },
          body: JSON.stringify(request),
          signal: AbortSignal.timeout(config.timeoutMs ?? 12 * 60_000),
        });
      } catch (error) {
        throw new RetryableError(
          `Không gọi được dịch vụ giọng đọc: ${error instanceof Error ? error.message : String(error)}`,
          'tts_unreachable',
          { cause: error },
        );
      }
      if (!res.ok) {
        const body: unknown = await res.json().catch(() => null);
        const parsed = TtsErrorSchema.safeParse(body);
        const detail = parsed.success ? parsed.data.error.message : `HTTP ${res.status}`;
        const retryable =
          parsed.success && parsed.data.error.retryable !== undefined
            ? parsed.data.error.retryable
            : res.status >= 500 || res.status === 429 || res.status === 408;
        if (retryable) throw new RetryableError(`Dịch vụ giọng đọc lỗi: ${detail}`, 'tts_error');
        throw new PermanentError(`Dịch vụ giọng đọc từ chối: ${detail}`, 'tts_rejected');
      }
      const parsed = TtsResponseSchema.safeParse(await res.json().catch(() => null));
      if (!parsed.success) {
        throw new RetryableError(
          'Dịch vụ giọng đọc trả về dữ liệu không đúng hợp đồng.',
          'tts_bad_response',
        );
      }
      return parsed.data;
    },
  };
}
