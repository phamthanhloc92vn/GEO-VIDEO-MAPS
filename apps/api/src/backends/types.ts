import type { VideoSpec } from '@geovideo/scene-spec';
import type { TtsRequest, TtsResponse } from '@geovideo/cloud-contract';
import type { RenderInfo } from '../models.js';

export interface RenderJob {
  renderId: string;
  projectId: string;
  /** Final spec: voice-over done, every asset url fetchable by the backend (https or studio-public). */
  spec: VideoSpec;
  /** R2 key the MP4 must end up at. */
  outputKey: string;
}

/** Opaque JSON a backend returns from `start` and gets back in `progress` / `finalize` / `cancel`. */
export type BackendHandle = Record<string, unknown>;

export interface StartedRender {
  handle: BackendHandle;
  lambdaRenderId?: string;
  lambdaBucket?: string;
}

export interface BackendProgress {
  done: boolean;
  /** 0..1 of the render itself. */
  progress: number;
  stage?: string;
  /** Set when the render cannot succeed (`retryable` = asking again may help). */
  error?: { message: string; code?: string; retryable?: boolean };
  /** Present when done. */
  info?: RenderInfo;
}

export interface RenderBackend {
  readonly id: 'lambda' | 'local';
  start(job: RenderJob): Promise<StartedRender>;
  progress(handle: BackendHandle): Promise<BackendProgress>;
  /** Called once after `done`: make sure the MP4 is at `job.outputKey` in R2 (the local backend copies it). */
  finalize?(handle: BackendHandle, job: RenderJob): Promise<void>;
  /** Best effort; errors are logged by the caller, never fatal. */
  cancel?(handle: BackendHandle): Promise<void>;
}

export interface TtsBackend {
  synthesize(request: TtsRequest): Promise<TtsResponse>;
}
