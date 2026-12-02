export type RenderState = 'queued' | 'voiceover' | 'rendering' | 'done' | 'failed' | 'cancelled';
export const TERMINAL_STATES: readonly RenderState[] = ['done', 'failed', 'cancelled'];
export const isTerminal = (s: RenderState): boolean => TERMINAL_STATES.includes(s);

export type AssetKind = 'image' | 'video' | 'audio' | 'logo' | 'floorplan';

export interface Project {
  id: string;
  name: string;
  spec: unknown;
  brief: unknown | null;
  createdAt: number;
  updatedAt: number;
}

export interface Asset {
  id: string;
  projectId: string;
  kind: AssetKind;
  source: 'upload' | 'generated';
  name: string | null;
  r2Key: string;
  contentType: string;
  sizeBytes: number;
  createdAt: number;
}

export type QualityId = 'preview720' | 'full';

export interface RenderInfo {
  durationSec?: number;
  width?: number;
  height?: number;
  fps?: number;
  sizeBytes?: number;
  hasAudio?: boolean;
  /** Scenes lengthened to fit their narration. */
  changes?: { sceneId: string; fromSec: number; toSec: number; reason: string }[];
  credits?: string[];
  voice?: { provider: string; voice: string; speed?: number };
  [key: string]: unknown;
}

export interface Render {
  id: string;
  projectId: string;
  state: RenderState;
  progress: number;
  stage: string | null;
  backend: string;
  quality: QualityId;
  voiceover: boolean;
  voiceProvider: string | null;
  voice: string | null;
  voiceSpeed: number | null;
  spec: unknown;
  voicedSpec: unknown | null;
  tick: number;
  cancelRequested: boolean;
  backendHandle: Record<string, unknown> | null;
  lambdaRenderId: string | null;
  lambdaBucket: string | null;
  mp4Key: string | null;
  srtKey: string | null;
  previewKey: string | null;
  info: RenderInfo | null;
  errorCode: string | null;
  error: string | null;
  createdAt: number;
  updatedAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  deadlineAt: number;
}
