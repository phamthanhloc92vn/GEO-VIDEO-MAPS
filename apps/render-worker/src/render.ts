import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseVideoSpec } from '@geovideo/scene-spec';
import { makeCancelSignal, renderMedia, selectComposition } from '@remotion/renderer';
import type { ChromiumOptions } from '@remotion/renderer';
import { getBundle } from './bundle.js';
import { defaultConcurrency } from './concurrency.js';
import { RenderCancelledError, SpecValidationError } from './errors.js';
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
  const spec = parsed.data;

  const startedAt = Date.now();
  const emit = options.onProgress ?? (() => {});
  const compositionId = options.compositionId ?? 'RealEstateVideo';
  const outPath = resolve(options.outPath);
  const concurrency = options.concurrency ?? defaultConcurrency();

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
    };
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
  }
}
