import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseVideoSpec } from '@geovideo/scene-spec';
import { makeCancelSignal, renderMedia, selectComposition } from '@remotion/renderer';
import type { ChromiumOptions } from '@remotion/renderer';
import { copyPublicFilesIntoBundle, getBundle } from './bundle.js';
import type { PublicFile } from './bundle.js';
import { defaultConcurrency } from './concurrency.js';
import { RenderCancelledError, SpecValidationError } from './errors.js';
import { copyClipsIntoBundle, prepareVoiceover, writeSrt } from './voiceover.js';
import type { PreparedVoiceover, VoiceoverRenderOptions } from './voiceover.js';
import type { SceneChange } from '@geovideo/voiceover';
import { bundlingProgress, doneProgress, normalizeRenderProgress } from './progress.js';
import type { RenderProgress } from './progress.js';

export type RenderCodec = 'h264' | 'h265' | 'vp8' | 'vp9';

export interface RenderVideoOptions {
  spec: unknown;
  outPath: string;
  compositionId?: string;
  /** Parallel Chrome tabs; default defaultConcurrency(). */
  concurrency?: number;
  onProgress?: (progress: RenderProgress) => void;
  signal?: AbortSignal;
  crf?: number;
  codec?: RenderCodec;
  mapStyleUrl?: string;
  /** Reuse an existing bundle directory instead of bundling apps/studio. */
  bundleDir?: string;
  /**
   * Generate a Piper voice-over for every scene with `narration` (scene durations grow to fit it),
   * burn in subtitles and write `<out>.srt` next to the MP4. `true` = default Piper files
   * (env PIPER_PATH / PIPER_MODEL / PIPER_CONFIG, else tools/piper); an object overrides them.
   */
  voiceover?: boolean | VoiceoverRenderOptions;
  /** Extra local files copied into the bundle's public/ folder (e.g. user photos), see PublicFile. */
  publicFiles?: readonly PublicFile[];
  /** Called once the voice-over is ready (before bundling/rendering). */
  onVoiceover?: (info: PreparedVoiceover & { srtPath: string }) => void;
}

export interface RenderVoiceoverInfo {
  srtPath: string;
  /** Scenes that were extended to fit their narration. */
  changes: SceneChange[];
  clips: number;
  cachedClips: number;
  credits: string[];
}

export interface RenderVideoResult {
  outPath: string;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  totalFrames: number;
  sizeBytes: number;
  elapsedMs: number;
  /** Present when `voiceover` was requested. */
  voiceover?: RenderVoiceoverInfo;
}

/**
 * Settings from remotion.config.ts only apply to the Remotion CLI, so the Node API gets them
 * explicitly. WebGL (MapLibre) in headless Chrome on Windows needs ANGLE.
 */
export const CHROMIUM_OPTIONS: ChromiumOptions = { gl: 'angle' };
export const DELAY_RENDER_TIMEOUT_MS = 90_000;

/**
 * Default quality for h264/h265. Remotion's default (18) is near-lossless and makes detailed map
 * footage ~40 Mbps; 23 (x264's own default) is visually clean and ~3-4x smaller, which matters for
 * social uploads. Lower = better quality, larger file. Override with `crf`.
 */
export const DEFAULT_CRF: Partial<Record<RenderCodec, number>> = { h264: 23, h265: 26 };

export async function renderVideo(options: RenderVideoOptions): Promise<RenderVideoResult> {
  // Validate first: no bundling / browser for invalid input.
  const parsed = parseVideoSpec(options.spec);
  if (!parsed.success) throw new SpecValidationError(parsed.errors);
  let spec = parsed.data;

  const startedAt = Date.now();
  const emit = options.onProgress ?? (() => {});
  const compositionId = options.compositionId ?? 'RealEstateVideo';
  const outPath = resolve(options.outPath);
  const concurrency = options.concurrency ?? defaultConcurrency();

  // Voice-over first: it can fail fast (Piper missing) and it changes scene durations, which the
  // composition metadata (total frames) is derived from.
  let voiceoverInfo: RenderVoiceoverInfo | undefined;
  let clipFiles: string[] = [];
  if (options.voiceover) {
    const voiceOptions = options.voiceover === true ? {} : options.voiceover;
    const prepared = await prepareVoiceover(spec, voiceOptions);
    spec = prepared.spec;
    clipFiles = prepared.result.clips.map((c) => c.file);
    const srtPath = await writeSrt(outPath, prepared.srt);
    voiceoverInfo = {
      srtPath,
      changes: prepared.result.changes,
      clips: prepared.result.clips.length,
      cachedClips: prepared.result.clips.filter((c) => c.cached).length,
      credits: prepared.result.credits,
    };
    options.onVoiceover?.({ ...prepared, srtPath });
  }

  if (options.signal?.aborted) throw new RenderCancelledError();
  const { cancelSignal, cancel } = makeCancelSignal();
  const onAbort = () => cancel();
  options.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    emit(bundlingProgress(0));
    const serveUrl = await getBundle({
      ...(options.bundleDir ? { reuseDir: options.bundleDir } : {}),
      onProgress: (p) => emit(bundlingProgress(p)),
    });

    // The bundle cache keeps one bundle per process and Remotion copies public/ at bundle time, so
    // clips generated after (or independently of) that bundle are copied into it explicitly.
    await copyClipsIntoBundle(serveUrl, clipFiles);
    await copyPublicFilesIntoBundle(serveUrl, options.publicFiles ?? []);

    // Remotion merges the composition's defaultProps (e.g. mapWorkerUrl) with these inputProps.
    const inputProps: Record<string, unknown> = { spec };
    if (options.mapStyleUrl) inputProps['mapStyleUrl'] = options.mapStyleUrl;

    const composition = await selectComposition({
      serveUrl,
      id: compositionId,
      inputProps,
      chromiumOptions: CHROMIUM_OPTIONS,
      timeoutInMilliseconds: DELAY_RENDER_TIMEOUT_MS,
    });

    const totalFrames = composition.durationInFrames;
    const renderStart = Date.now();
    emit(normalizeRenderProgress({ renderedFrames: 0, encodedFrames: 0 }, totalFrames, 0));

    const codec = options.codec ?? 'h264';
    const crf = options.crf ?? DEFAULT_CRF[codec];
    try {
      await renderMedia({
        composition,
        serveUrl,
        codec,
        outputLocation: outPath,
        inputProps,
        chromiumOptions: CHROMIUM_OPTIONS,
        imageFormat: 'jpeg',
        timeoutInMilliseconds: DELAY_RENDER_TIMEOUT_MS,
        overwrite: true,
        concurrency,
        cancelSignal,
        ...(crf !== undefined ? { crf } : {}),
        onProgress: (p) => emit(normalizeRenderProgress(p, totalFrames, Date.now() - renderStart)),
      });
    } catch (error) {
      if (options.signal?.aborted) throw new RenderCancelledError();
      throw error;
    }

    emit(doneProgress(totalFrames));
    const { size } = await stat(outPath);
    return {
      outPath,
      durationSec: totalFrames / composition.fps,
      width: composition.width,
      height: composition.height,
      fps: composition.fps,
      totalFrames,
      sizeBytes: size,
      elapsedMs: Date.now() - startedAt,
      ...(voiceoverInfo ? { voiceover: voiceoverInfo } : {}),
    };
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
  }
}
