import { parseVideoSpec } from '@geovideo/scene-spec';
import { makeCancelSignal, renderStill, selectComposition } from '@remotion/renderer';
import { copyPublicFilesIntoBundle, getBundle } from './bundle.js';
import type { PublicFile } from './bundle.js';
import { RenderCancelledError, SpecValidationError } from './errors.js';
import { CHROMIUM_OPTIONS, DELAY_RENDER_TIMEOUT_MS } from './render.js';

export type StillFormat = 'png' | 'jpeg';

export interface RenderStillFrameOptions {
  spec: unknown;
  /** Frame to render (clamped to the composition). Default 0. */
  frame?: number;
  /** Downscale so the image is at most this many pixels wide (never upscales). Default 1280. */
  maxWidth?: number;
  /** Default 'jpeg' (small; maps are photographic). */
  format?: StillFormat;
  /** JPEG quality 1-100 (default 80). */
  jpegQuality?: number;
  compositionId?: string;
  mapStyleUrl?: string;
  bundleDir?: string;
  publicFiles?: readonly PublicFile[];
  signal?: AbortSignal;
}

export interface RenderStillFrameResult {
  data: Buffer;
  mimeType: 'image/png' | 'image/jpeg';
  /** Frame that was rendered (after clamping). */
  frame: number;
  timeSec: number;
  totalFrames: number;
  fps: number;
  /** Size of the returned image. */
  width: number;
  height: number;
  /** Full-size composition dimensions. */
  compositionWidth: number;
  compositionHeight: number;
  elapsedMs: number;
}

export const DEFAULT_STILL_MAX_WIDTH = 1280;

/** Scale factor (<= 1) that brings `width` down to `maxWidth`. */
export function stillScale(width: number, maxWidth: number): number {
  if (!(width > 0) || !(maxWidth > 0) || width <= maxWidth) return 1;
  return maxWidth / width;
}

/**
 * Renders ONE frame of the composition to an in-memory image (Remotion `renderStill`, same bundle
 * cache and Chrome settings as `renderVideo`). Needs Internet for map tiles and fonts.
 */
export async function renderStillFrame(
  options: RenderStillFrameOptions,
): Promise<RenderStillFrameResult> {
  const parsed = parseVideoSpec(options.spec);
  if (!parsed.success) throw new SpecValidationError(parsed.errors);
  const spec = parsed.data;
  const startedAt = Date.now();
  if (options.signal?.aborted) throw new RenderCancelledError();
  const { cancelSignal, cancel } = makeCancelSignal();
  const onAbort = () => cancel();
  options.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    const serveUrl = await getBundle(options.bundleDir ? { reuseDir: options.bundleDir } : {});
    await copyPublicFilesIntoBundle(serveUrl, options.publicFiles ?? []);

    const inputProps: Record<string, unknown> = { spec };
    if (options.mapStyleUrl) inputProps['mapStyleUrl'] = options.mapStyleUrl;
    const composition = await selectComposition({
      serveUrl,
      id: options.compositionId ?? 'RealEstateVideo',
      inputProps,
      chromiumOptions: CHROMIUM_OPTIONS,
      timeoutInMilliseconds: DELAY_RENDER_TIMEOUT_MS,
    });

    const frame = Math.min(
      composition.durationInFrames - 1,
      Math.max(0, Math.round(options.frame ?? 0)),
    );
    const scale = stillScale(composition.width, options.maxWidth ?? DEFAULT_STILL_MAX_WIDTH);
    const format = options.format ?? 'jpeg';
    let result;
    try {
      result = await renderStill({
        composition,
        serveUrl,
        frame,
        output: null,
        inputProps,
        imageFormat: format,
        jpegQuality: options.jpegQuality ?? 80,
        scale,
        chromiumOptions: CHROMIUM_OPTIONS,
        timeoutInMilliseconds: DELAY_RENDER_TIMEOUT_MS,
        cancelSignal,
        logLevel: 'warn',
      });
    } catch (error) {
      if (options.signal?.aborted) throw new RenderCancelledError();
      throw error;
    }
    if (!result.buffer) throw new Error('renderStill returned no image data');
    return {
      data: result.buffer,
      mimeType: format === 'png' ? 'image/png' : 'image/jpeg',
      frame,
      timeSec: frame / composition.fps,
      totalFrames: composition.durationInFrames,
      fps: composition.fps,
      width: Math.round(composition.width * scale),
      height: Math.round(composition.height * scale),
      compositionWidth: composition.width,
      compositionHeight: composition.height,
      elapsedMs: Date.now() - startedAt,
    };
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
  }
}
