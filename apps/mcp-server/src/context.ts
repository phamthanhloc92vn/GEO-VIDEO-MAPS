import type { Geocoder } from '@geovideo/geo-services';
import type { FetchLike } from '@geovideo/geo-services';
import type { PublicFile } from '@geovideo/render-worker';
import type { VideoSpec } from '@geovideo/scene-spec';
import type { JobQueue, JobRunner } from './jobs.js';
import type { Workspace } from './workspace.js';

export type StillFormat = 'png' | 'jpeg';

export interface StillRequest {
  spec: VideoSpec;
  frame: number;
  maxWidth: number;
  format: StillFormat;
  publicFiles: PublicFile[];
  signal?: AbortSignal | undefined;
}

export interface StillResponse {
  data: Uint8Array;
  mimeType: 'image/png' | 'image/jpeg';
  frame: number;
  timeSec: number;
  width: number;
  height: number;
  elapsedMs: number;
}

export type StillRenderer = (request: StillRequest) => Promise<StillResponse>;

export interface VoiceChoice {
  provider?: 'piper' | 'fptai' | undefined;
  voice?: string | undefined;
  speed?: number | undefined;
}

/** What the render queue's runner receives (everything already validated and prepared). */
export interface RenderJobRequest {
  /** Spec after asset preparation and the quality override (what is really rendered). */
  spec: VideoSpec;
  publicFiles: PublicFile[];
  projectId: string;
  outputName: string;
  quality: 'preview720' | 'full';
  voiceover: boolean;
  voice: VoiceChoice;
}

/** Everything the server needs from the outside world; tests inject fakes for all of it. */
export interface ServerDeps {
  workspace: Workspace;
  /** apps/studio/public */
  studioPublicDir: string;
  /** Process-wide Nominatim client (rate limit + cache): create ONE and share it. */
  geocoder: Geocoder;
  /** Used for OSRM (and anything else that talks HTTP). */
  fetch: FetchLike;
  renderStill: StillRenderer;
  runRender: JobRunner<RenderJobRequest>;
  env?: Record<string, string | undefined>;
  /** Diagnostics go to stderr (stdout is the MCP channel). */
  log?: (message: string) => void;
  version?: string;
}

export interface ServerContext extends Required<Pick<ServerDeps, 'log'>> {
  deps: ServerDeps;
  queue: JobQueue<RenderJobRequest>;
  /** Serializes preview stills (one Chrome at a time for previews). */
  stillLock: <T>(fn: () => Promise<T>) => Promise<T>;
}
