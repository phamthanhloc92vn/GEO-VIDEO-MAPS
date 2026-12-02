// Copies what the browser preview needs from the repo into public/ (both are git-ignored):
//  - maplibre-gl-worker.mjs: MapLibre v6 loads its worker from a separate file (like apps/studio)
//  - sample/: the bundled sample images/music that the example spec points to (studio's staticFile files)
/* global console */
import { cpSync, copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const publicDir = join(here, '..', 'public');
mkdirSync(publicDir, { recursive: true });

const worker = join(
  dirname(require.resolve('maplibre-gl/package.json')),
  'dist/maplibre-gl-worker.mjs',
);
copyFileSync(worker, join(publicDir, 'maplibre-gl-worker.mjs'));

const sample = join(here, '..', '..', 'studio', 'public', 'sample');
if (existsSync(sample)) {
  cpSync(sample, join(publicDir, 'sample'), { recursive: true });
} else {
  console.warn('apps/studio/public/sample not found: the example spec images will not preview');
}
console.log('Copied maplibre-gl-worker.mjs and sample/ to apps/web/public/');
