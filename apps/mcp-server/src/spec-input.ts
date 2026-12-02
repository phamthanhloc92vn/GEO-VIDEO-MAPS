import { join } from 'node:path';
import { z } from 'zod';
import { parseVideoSpec, getSceneTimeline, getTotalDurationSec } from '@geovideo/scene-spec';
import type { SpecError, VideoSpec } from '@geovideo/scene-spec';
import { assertSlug, slugify } from './safe-path.js';
import type { Workspace } from './workspace.js';

/** Input fields shared by every tool that takes a VideoSpec. */
export const specInputShape = {
  spec: z
    .union([z.record(z.string(), z.unknown()), z.string()])
    .optional()
    .describe(
      'The VideoSpec as a JSON object (or its JSON text). Use this for a spec you just wrote or edited.',
    ),
  specPath: z
    .string()
    .optional()
    .describe(
      'Path of a spec JSON file INSIDE the workspace, relative to it (e.g. "projects/sakura-riverside/spec.json"). No "..", no absolute paths outside the workspace.',
    ),
  projectId: z
    .string()
    .optional()
    .describe(
      "Project id (slug). Alone: use that project's saved spec.json. Together with `spec`: the project the spec belongs to.",
    ),
} satisfies z.ZodRawShape;

export interface SpecInputArgs {
  spec?: Record<string, unknown> | string | undefined;
  specPath?: string | undefined;
  projectId?: string | undefined;
}

export interface LoadedSpec {
  /** Unvalidated JSON (parse it with parseVideoSpec). */
  raw: unknown;
  source: 'inline' | 'file' | 'project';
  /** Workspace-relative path when the spec came from a file. */
  path?: string;
  /** Project the spec belongs to (explicit, from the path, or undefined). */
  projectId?: string;
}

const PROJECT_PATH_RE = /^projects\/([^/]+)\//;

/** Reads the spec from exactly one of: inline JSON, a workspace file, a saved project. */
export async function loadSpecInput(ws: Workspace, args: SpecInputArgs): Promise<LoadedSpec> {
  const { spec, specPath, projectId } = args;
  if (spec !== undefined && specPath !== undefined) {
    throw new Error('Chỉ truyền MỘT trong `spec` hoặc `specPath`, không truyền cả hai.');
  }
  if (projectId !== undefined) assertSlug(projectId);

  if (spec !== undefined) {
    let raw: unknown = spec;
    if (typeof spec === 'string') {
      try {
        raw = JSON.parse(spec);
      } catch (error) {
        throw new Error(
          `\`spec\` là chuỗi nhưng không phải JSON hợp lệ: ${(error as Error).message}`,
          { cause: error },
        );
      }
    }
    return { raw, source: 'inline', ...(projectId ? { projectId } : {}) };
  }
  if (specPath !== undefined) {
    const abs = await ws.resolve(specPath, 'specPath');
    const rel = ws.rel(abs);
    let raw: unknown;
    try {
      raw = await ws.readJson(abs);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      throw new Error(
        code === 'ENOENT'
          ? `Không có file spec "${rel}" trong workspace. Dùng list_projects để xem các project đã lưu.`
          : `Không đọc được "${rel}": ${(error as Error).message}`,
        { cause: error },
      );
    }
    const inferred = PROJECT_PATH_RE.exec(rel)?.[1];
    const id = projectId ?? inferred;
    return { raw, source: 'file', path: rel, ...(id ? { projectId: id } : {}) };
  }
  if (projectId !== undefined) {
    const abs = join(ws.projectDir(projectId), 'spec.json');
    let raw: unknown;
    try {
      raw = await ws.readJson(abs);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      throw new Error(
        code === 'ENOENT'
          ? `Project "${projectId}" chưa có spec.json. Dùng list_projects để xem các project, hoặc build_spec_from_brief để tạo.`
          : `Không đọc được spec của project "${projectId}": ${(error as Error).message}`,
        { cause: error },
      );
    }
    return { raw, source: 'project', path: ws.rel(abs), projectId };
  }
  throw new Error(
    'Cần một trong: `spec` (JSON), `specPath` (file trong workspace) hoặc `projectId`.',
  );
}

export class SpecInvalidForToolError extends Error {
  constructor(readonly issues: SpecError[]) {
    super(
      `VideoSpec không hợp lệ (${issues.length} lỗi). Dùng validate_spec để xem chi tiết:\n${issues
        .slice(0, 20)
        .map((i) => `  - ${i.path}: ${i.message}`)
        .join('\n')}${issues.length > 20 ? `\n  ... và ${issues.length - 20} lỗi nữa` : ''}`,
    );
    this.name = 'SpecInvalidForToolError';
  }
}

/** loadSpecInput + parseVideoSpec; throws a readable error listing the issues by path. */
export async function loadValidSpec(
  ws: Workspace,
  args: SpecInputArgs,
): Promise<LoadedSpec & { spec: VideoSpec }> {
  const loaded = await loadSpecInput(ws, args);
  const parsed = parseVideoSpec(loaded.raw);
  if (!parsed.success) throw new SpecInvalidForToolError(parsed.errors);
  return { ...loaded, spec: parsed.data };
}

/** Project id for a spec: explicit/inferred one, else a slug of the project name. */
export function projectIdFor(loaded: LoadedSpec, spec: VideoSpec): string {
  return loaded.projectId ?? slugify(spec.project.name);
}

const wordCount = (text: string): number => text.split(/\s+/).filter(Boolean).length;
export const MAX_WORDS_PER_SEC = 2.5;

export interface SceneOverview {
  index: number;
  id: string;
  type: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  transition: string;
  narrationWords: number;
  wordsPerSec: number | null;
}

export interface SpecOverview {
  title: string;
  aspectRatio: string;
  resolution: string;
  fps: number;
  totalSec: number;
  sceneCount: number;
  scenes: SceneOverview[];
  warnings: string[];
}

const r2 = (n: number): number => Math.round(n * 100) / 100;

/** Timeline summary of a valid spec plus writing warnings (too much narration for a scene). */
export function overviewOf(spec: VideoSpec): SpecOverview {
  const timeline = getSceneTimeline(spec);
  const warnings: string[] = [];
  const scenes = spec.scenes.map((scene, index): SceneOverview => {
    const t = timeline[index];
    const words = scene.narration ? wordCount(scene.narration) : 0;
    const wps = words > 0 ? words / scene.durationSec : null;
    if (wps !== null && wps > MAX_WORDS_PER_SEC) {
      warnings.push(
        `Scene "${scene.id}": lời đọc ${words} từ trong ${scene.durationSec}s (${r2(wps)} từ/giây > ${MAX_WORDS_PER_SEC}). ` +
          'Rút gọn lời đọc hoặc kéo dài scene (khi render có giọng đọc, scene tự kéo dài cho vừa lời).',
      );
    }
    return {
      index,
      id: scene.id,
      type: scene.type,
      startSec: r2(t?.startSec ?? 0),
      endSec: r2(t?.endSec ?? 0),
      durationSec: scene.durationSec,
      transition: scene.transition
        ? `${scene.transition.type} ${scene.transition.durationSec}s`
        : 'none',
      narrationWords: words,
      wordsPerSec: wps === null ? null : r2(wps),
    };
  });
  return {
    title: spec.meta.title,
    aspectRatio: spec.meta.aspectRatio,
    resolution: spec.meta.resolution,
    fps: spec.meta.fps,
    totalSec: r2(getTotalDurationSec(spec)),
    sceneCount: spec.scenes.length,
    scenes,
    warnings,
  };
}

export interface FrameQuery {
  atSec?: number | undefined;
  sceneId?: string | undefined;
  fraction?: number | undefined;
}

/** Frame to preview: absolute time, or a position inside one scene (default: its middle). */
export function resolveFrame(
  spec: VideoSpec,
  query: FrameQuery,
): { frame: number; timeSec: number } {
  const timeline = getSceneTimeline(spec);
  const fps = spec.meta.fps;
  const last = Math.max(0, (timeline.at(-1)?.endFrame ?? 1) - 1);
  let frame: number;
  if (query.sceneId !== undefined) {
    const t = timeline.find((s) => s.sceneId === query.sceneId);
    if (!t) {
      throw new Error(
        `Không có scene "${query.sceneId}". Các scene: ${spec.scenes.map((s) => s.id).join(', ')}.`,
      );
    }
    const fraction = Math.min(1, Math.max(0, query.fraction ?? 0.5));
    frame = Math.round(t.startFrame + fraction * (t.endFrame - t.startFrame));
  } else if (query.atSec !== undefined) {
    frame = Math.round(query.atSec * fps);
  } else {
    throw new Error('Cần `atSec` (giây từ đầu video) hoặc `sceneId` (kèm `fraction` 0..1).');
  }
  frame = Math.min(last, Math.max(0, frame));
  return { frame, timeSec: r2(frame / fps) };
}

/** Which scenes are on screen at a time (two during a transition). */
export function scenesAt(spec: VideoSpec, timeSec: number): string[] {
  return getSceneTimeline(spec)
    .filter((t) => timeSec >= t.startSec - 1e-9 && timeSec < t.endSec + 1e-9)
    .map((t) => t.sceneId);
}
