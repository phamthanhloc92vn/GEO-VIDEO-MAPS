import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, stat } from 'node:fs/promises';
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

/** A local file that must be reachable as `staticFile(publicPath)` while rendering. */
export interface PublicFile {
  /** Absolute path of the source file. */
  file: string;
  /** Path relative to `public/`, forward slashes, e.g. "ws/ab12cd/anh.jpg". */
  publicPath: string;
}

/**
 * Copies files into `<serveUrl>/public/<publicPath>` of an already-built bundle (the bundle cache
 * keeps one bundle per process and Remotion only copies `public/` at bundle time). Files whose
 * target exists with the same size are kept. Returns how many were copied.
 */
export async function copyPublicFilesIntoBundle(
  serveUrl: string,
  files: readonly PublicFile[],
): Promise<number> {
  if (/^https?:/i.test(serveUrl) || files.length === 0) return 0;
  let copied = 0;
  for (const { file, publicPath } of files) {
    const target = join(serveUrl, 'public', ...publicPath.split('/'));
    const [src, existing] = await Promise.all([stat(file), stat(target).catch(() => null)]);
    if (existing && existing.size === src.size) continue;
    await mkdir(dirname(target), { recursive: true });
    await copyFile(file, target);
    copied++;
  }
  return copied;
}
