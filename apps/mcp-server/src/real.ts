import { execFile } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type * as WorkerModule from '@geovideo/render-worker';
import type { RenderJobRequest, StillRenderer } from './context.js';
import type { JobRunner } from './jobs.js';
import type { Workspace } from './workspace.js';

const execFileAsync = promisify(execFile);

type Worker = typeof WorkerModule;
let worker: Promise<Worker> | null = null;
/** Loaded on first use: bundler/renderer are heavy and tools like validate_spec do not need them. */
const loadWorker = (): Promise<Worker> => (worker ??= import('@geovideo/render-worker'));

export interface RealRenderersOptions {
  workspace: Workspace;
  /** Parallel Chrome tabs (default: render-worker's defaultConcurrency). */
  concurrency?: number | undefined;
  log?: (message: string) => void;
}

/** Downscaled 720p (short edge) copy of a finished render, for sharing / quick viewing. */
export async function make720pCopy(input: string, output: string): Promise<void> {
  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-v',
      'error',
      '-i',
      input,
      '-vf',
      "scale='if(gt(iw,ih),-2,720)':'if(gt(iw,ih),720,-2)'",
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '26',
      '-c:a',
      'copy',
      '-movflags',
      '+faststart',
      output,
    ],
    { maxBuffer: 8 * 1024 * 1024 },
  );
}

export function createRealRenderers(options: RealRenderersOptions): {
  renderStill: StillRenderer;
  runRender: JobRunner<RenderJobRequest>;
} {
  const { workspace } = options;
  const log = options.log ?? (() => {});

  const renderStill: StillRenderer = async (req) => {
    const rw = await loadWorker();
    const r = await rw.renderStillFrame({
      spec: req.spec,
      frame: req.frame,
      maxWidth: req.maxWidth,
      format: req.format,
      publicFiles: req.publicFiles,
      ...(req.signal ? { signal: req.signal } : {}),
    });
    return {
      data: r.data,
      mimeType: r.mimeType,
      frame: r.frame,
      timeSec: r.timeSec,
      width: r.width,
      height: r.height,
      elapsedMs: r.elapsedMs,
    };
  };

  const runRender: JobRunner<RenderJobRequest> = async (req, ctx) => {
    const rw = await loadWorker();
    const dir = join(workspace.projectDir(req.projectId), 'renders', ctx.jobId);
    await mkdir(dir, { recursive: true });
    await workspace.writeJson(join(dir, 'spec.json'), req.spec);
    const outPath = join(dir, `${req.outputName}.mp4`);
    const warnings: string[] = [];

    const result = await rw.renderVideo({
      spec: req.spec,
      outPath,
      publicFiles: req.publicFiles,
      signal: ctx.signal,
      ...(options.concurrency ? { concurrency: options.concurrency } : {}),
      voiceover: req.voiceover
        ? {
            outDir: workspace.voiceoverCacheDir,
            voice: req.voice,
            onVoice: (v) => log(`Giọng đọc: ${v.provider} / ${v.voice}`),
            onClip: (done, total, sceneId, cached) => {
              ctx.stage({
                stage: 'bundling',
                progress: (done / Math.max(1, total)) * 0.5,
                message: `Tạo giọng đọc ${done}/${total} (${sceneId}${cached ? ', cache' : ''})`,
              });
            },
          }
        : false,
      onProgress: (p) => {
        const stage = p.stage === 'done' ? 'encoding' : p.stage;
        ctx.stage({
          stage,
          progress: stage === 'bundling' && req.voiceover ? 0.5 + p.progress * 0.5 : p.progress,
          etaSec: p.etaSec,
          message:
            stage === 'bundling'
              ? 'Bundle dự án'
              : stage === 'rendering'
                ? `Dựng khung hình ${p.renderedFrames}/${p.totalFrames}`
                : `Mã hoá ${p.encodedFrames}/${p.totalFrames}`,
        });
      },
    });

    if (result.voiceover) {
      const v = result.voiceover;
      warnings.push(
        `Giọng đọc: ${v.clips} đoạn (${v.cachedClips} lấy từ cache).` +
          (v.credits.length ? ` Ghi công trong video: ${v.credits.join('; ')}.` : ''),
      );
      for (const c of v.changes) {
        warnings.push(
          `Scene "${c.sceneId}" kéo dài ${c.fromSec}s -> ${c.toSec}s cho vừa lời đọc (${c.reason}).`,
        );
      }
    }

    let hasAudio: boolean | undefined;
    let preview720: string | undefined;
    try {
      const probe = await rw.probeVideo(outPath);
      hasAudio = probe.hasAudio;
      if (req.quality === 'full' && Math.min(probe.width, probe.height) > 720) {
        const out720 = join(dir, `${req.outputName}-720p.mp4`);
        await make720pCopy(outPath, out720);
        preview720 = workspace.rel(out720);
      }
    } catch (error) {
      warnings.push(
        `Không tạo được bản 720p / ffprobe: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    return {
      outputs: {
        mp4: workspace.rel(outPath),
        ...(result.voiceover ? { srt: workspace.rel(result.voiceover.srtPath) } : {}),
        ...(preview720 ? { preview720 } : {}),
      },
      sizeBytes: result.sizeBytes,
      durationSec: result.durationSec,
      width: result.width,
      height: result.height,
      fps: result.fps,
      ...(hasAudio !== undefined ? { hasAudio } : {}),
      warnings,
    };
  };

  return { renderStill, runRender };
}
