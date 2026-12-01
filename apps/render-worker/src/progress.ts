export type RenderStage = 'bundling' | 'rendering' | 'encoding' | 'done';

export interface RenderProgress {
  stage: RenderStage;
  /** 0..1 within the current stage ('done' is always 1). */
  progress: number;
  renderedFrames: number;
  encodedFrames: number;
  totalFrames: number;
  /** Estimated seconds remaining (only while rendering/encoding and once enough is known). */
  etaSec?: number;
}

export interface RemotionProgressLike {
  renderedFrames: number;
  encodedFrames: number;
}

const clamp01 = (n: number): number => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

export function bundlingProgress(percent0to100: number): RenderProgress {
  return {
    stage: 'bundling',
    progress: clamp01(percent0to100 / 100),
    renderedFrames: 0,
    encodedFrames: 0,
    totalFrames: 0,
  };
}

/**
 * Remotion renders frames and encodes them concurrently. We report 'rendering' until every frame
 * is captured, then 'encoding' until every frame is encoded (and muxed).
 */
export function normalizeRenderProgress(
  p: RemotionProgressLike,
  totalFrames: number,
  elapsedMs: number,
): RenderProgress {
  const total = Math.max(1, totalFrames);
  const rendered = Math.min(total, Math.max(0, p.renderedFrames));
  const encoded = Math.min(total, Math.max(0, p.encodedFrames));
  const stage: RenderStage = rendered < total ? 'rendering' : 'encoding';
  const out: RenderProgress = {
    stage,
    progress: clamp01(stage === 'rendering' ? rendered / total : encoded / total),
    renderedFrames: rendered,
    encodedFrames: encoded,
    totalFrames: total,
  };
  const overall = (rendered + encoded) / (2 * total);
  if (overall >= 0.02 && overall < 1 && elapsedMs > 0) {
    out.etaSec = Math.round((elapsedMs * (1 - overall)) / overall / 1000);
  }
  return out;
}

export function doneProgress(totalFrames: number): RenderProgress {
  return {
    stage: 'done',
    progress: 1,
    renderedFrames: totalFrames,
    encodedFrames: totalFrames,
    totalFrames,
  };
}

/** Single-line progress bar for the CLI, e.g. "rendering [####------]  40.0%  96/240 fr  ETA 12s". */
export function formatProgressLine(p: RenderProgress, width = 24): string {
  const filled = Math.round(p.progress * width);
  const bar = '#'.repeat(filled) + '-'.repeat(width - filled);
  const pct = (p.progress * 100).toFixed(1).padStart(5);
  const parts = [`${p.stage.padEnd(9)} [${bar}] ${pct}%`];
  if (p.stage === 'rendering') parts.push(`${p.renderedFrames}/${p.totalFrames} fr`);
  if (p.stage === 'encoding') parts.push(`${p.encodedFrames}/${p.totalFrames} fr`);
  if (p.etaSec !== undefined) parts.push(`ETA ${p.etaSec}s`);
  return parts.join('  ');
}
