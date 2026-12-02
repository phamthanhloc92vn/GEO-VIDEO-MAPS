import {
  LOCAL_RENDER_SECRET_HEADER,
  LocalRenderStatusSchema,
  type LocalRenderStatus,
} from '@geovideo/cloud-contract';
import { PermanentError, RetryableError } from '../errors.js';
import type {
  BackendHandle,
  BackendProgress,
  RenderBackend,
  RenderJob,
  StartedRender,
} from './types.js';

export interface LocalBackendConfig {
  /** Base URL of `npm run serve -w @geovideo/render-worker`, e.g. http://127.0.0.1:8791 */
  baseUrl: string;
  secret: string;
  bucket: R2Bucket;
  fetch?: typeof fetch;
}

const REQUEST_TIMEOUT_MS = 30_000;
const COPY_TIMEOUT_MS = 10 * 60_000;

/**
 * Backend that renders on this PC through the local Node render service: the API pushes the spec,
 * polls the status and, once done, PULLS the MP4 into R2 (so the API serves local and Lambda
 * renders identically). Development and fallback path; the service only listens on 127.0.0.1.
 */
export function createLocalBackend(config: LocalBackendConfig): RenderBackend {
  const doFetch = config.fetch ?? fetch;
  const base = config.baseUrl.replace(/\/+$/, '');
  const headers = { [LOCAL_RENDER_SECRET_HEADER]: config.secret };

  async function call(
    path: string,
    init: RequestInit,
    timeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<Response> {
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      throw new RetryableError(
        `Không gọi được dịch vụ render local (${base}): ${error instanceof Error ? error.message : String(error)}. Đã chạy "npm run serve -w @geovideo/render-worker" chưa?`,
        'local_unreachable',
        { cause: error },
      );
    }
    if (res.status === 401 || res.status === 403) {
      await res.body?.cancel();
      throw new PermanentError(
        'Dịch vụ render local từ chối secret (LOCAL_RENDER_SECRET).',
        'local_forbidden',
      );
    }
    if (res.status >= 500) {
      const text = await res.text().catch(() => '');
      throw new RetryableError(
        `Dịch vụ render local lỗi ${res.status}: ${text.slice(0, 300)}`,
        'local_5xx',
      );
    }
    return res;
  }

  async function status(id: string): Promise<LocalRenderStatus> {
    const res = await call(`/render/${encodeURIComponent(id)}`, { headers });
    if (res.status === 404) {
      throw new PermanentError(
        'Dịch vụ render local không còn biết job này (đã khởi động lại?).',
        'local_job_lost',
      );
    }
    const parsed = LocalRenderStatusSchema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) {
      throw new RetryableError(
        'Dịch vụ render local trả về trạng thái không đọc được.',
        'local_bad_status',
      );
    }
    return parsed.data;
  }

  return {
    id: 'local',

    async start(job: RenderJob): Promise<StartedRender> {
      const res = await call('/render', {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ id: job.renderId, spec: job.spec }),
      });
      if (res.status === 400 || res.status === 422) {
        const text = await res.text().catch(() => '');
        throw new PermanentError(
          `Dịch vụ render local từ chối spec: ${text.slice(0, 500)}`,
          'local_rejected',
        );
      }
      if (!res.ok) {
        throw new RetryableError(`Dịch vụ render local trả về ${res.status}.`, 'local_error');
      }
      await res.body?.cancel();
      return { handle: { kind: 'local', id: job.renderId } };
    },

    async progress(handle: BackendHandle): Promise<BackendProgress> {
      const s = await status(String(handle['id']));
      if (s.state === 'failed' || s.state === 'cancelled') {
        return {
          done: false,
          progress: s.progress,
          error: {
            message:
              s.error ??
              (s.state === 'cancelled' ? 'Render local đã bị huỷ.' : 'Render local lỗi.'),
            code: 'local_render_failed',
            retryable: false,
          },
        };
      }
      if (s.state === 'done' && s.output) {
        return {
          done: true,
          progress: 1,
          stage: 'Hoàn thành',
          info: {
            sizeBytes: s.output.sizeBytes,
            durationSec: s.output.durationSec,
            width: s.output.width,
            height: s.output.height,
            fps: s.output.fps,
            hasAudio: s.output.hasAudio,
          },
        };
      }
      return { done: false, progress: s.progress, stage: s.message ?? s.stage };
    },

    async finalize(handle: BackendHandle, job: RenderJob): Promise<void> {
      const id = String(handle['id']);
      const existing = await config.bucket.head(job.outputKey);
      const s = await status(id);
      if (existing && s.output && existing.size === s.output.sizeBytes) return; // idempotent
      const res = await call(
        `/render/${encodeURIComponent(id)}/file`,
        { headers },
        COPY_TIMEOUT_MS,
      );
      if (!res.ok || !res.body) {
        throw new RetryableError(
          `Không tải được MP4 từ dịch vụ render local (HTTP ${res.status}).`,
          'local_download',
        );
      }
      await config.bucket.put(job.outputKey, res.body, {
        httpMetadata: { contentType: 'video/mp4' },
      });
    },

    async cancel(handle: BackendHandle): Promise<void> {
      const res = await call(`/render/${encodeURIComponent(String(handle['id']))}`, {
        method: 'DELETE',
        headers,
      });
      await res.body?.cancel();
    },
  };
}
