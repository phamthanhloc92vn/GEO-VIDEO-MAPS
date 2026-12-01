import { availableParallelism } from 'node:os';

/**
 * Default number of parallel Chrome tabs. Every tab runs its own WebGL MapLibre map (GPU and
 * network bound, several hundred MB each), so we use half the logical cores, capped at 4, at
 * least 1. Override with the `concurrency` option / `--concurrency`.
 */
export function defaultConcurrency(cores: number = availableParallelism()): number {
  return Math.max(1, Math.min(4, Math.floor(cores / 2)));
}
