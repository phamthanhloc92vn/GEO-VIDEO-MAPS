import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { bundle } from '@remotion/bundler';

const execFileAsync = promisify(execFile);

const here = dirname(fileURLToPath(import.meta.url));
/** apps/studio, a sibling of apps/render-worker (src/ and dist/ are both one level below it). */
export const STUDIO_DIR = resolve(here, '..', '..', 'studio');
export const STUDIO_ENTRY = join(STUDIO_DIR, 'src', 'index.ts');
export const STUDIO_PUBLIC_DIR = join(STUDIO_DIR, 'public');
const WORKER_FILE = join(STUDIO_PUBLIC_DIR, 'maplibre-gl-worker.mjs');
const COPY_SCRIPT = join(STUDIO_DIR, 'scripts', 'copy-maplibre-worker.mjs');

/** Makes sure studio/public/maplibre-gl-worker.mjs exists (runs the studio copy script if not). */
export async function ensureMapWorker(): Promise<void> {
  if (existsSync(WORKER_FILE)) return;
  if (existsSync(COPY_SCRIPT)) {
    try {
      await execFileAsync(process.execPath, [COPY_SCRIPT], { cwd: STUDIO_DIR });
    } catch {
      // fall through to the explicit check below
    }
  }
  if (!existsSync(WORKER_FILE)) {
    throw new Error(
      `Missing ${WORKER_FILE}. Run "npm install" (its postinstall copies it) or ` +
        `"node apps/studio/scripts/copy-maplibre-worker.mjs" from the repo root.`,
    );
  }
}

export interface GetBundleOptions {
  /** Use an already-built bundle directory (containing index.html) instead of bundling. */
  reuseDir?: string;
  /** Bundling progress, 0..100. */
  onProgress?: (percent: number) => void;
  /** Ignore the in-process cache and bundle again. */
  force?: boolean;
}

let cached: { key: string; promise: Promise<string> } | null = null;

/**
 * Bundles apps/studio/src/index.ts once per process and returns the serve URL (a local directory
 * path, which Remotion accepts). Studio imports packages from their built `dist`, so run
 * `npm run build` first.
 */
export function getBundle(options: GetBundleOptions = {}): Promise<string> {
  const key = options.reuseDir ? `dir:${resolve(options.reuseDir)}` : 'bundle';
  if (!options.force && cached?.key === key) {
    options.onProgress?.(100);
    return cached.promise;
  }
  const promise = (async () => {
    if (options.reuseDir) {
      const dir = resolve(options.reuseDir);
      if (!existsSync(join(dir, 'index.html'))) {
        throw new Error(`Bundle directory ${dir} has no index.html`);
      }
      options.onProgress?.(100);
      return dir;
    }
    if (!existsSync(STUDIO_ENTRY)) throw new Error(`Studio entry not found: ${STUDIO_ENTRY}`);
    await ensureMapWorker();
    return bundle({
      entryPoint: STUDIO_ENTRY,
      publicDir: STUDIO_PUBLIC_DIR,
      onProgress: (p) => options.onProgress?.(p),
    });
  })();
  cached = { key, promise };
  promise.catch(() => {
    if (cached?.promise === promise) cached = null;
  });
  return promise;
}
