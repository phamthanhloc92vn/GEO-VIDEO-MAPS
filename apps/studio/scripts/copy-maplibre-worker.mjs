// MapLibre v6 loads its web worker from a separate file that Remotion's webpack does not emit.
// Copy it into public/ so it is served via staticFile('maplibre-gl-worker.mjs').
/* global console */
import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const src = join(
  dirname(require.resolve('maplibre-gl/package.json')),
  'dist/maplibre-gl-worker.mjs',
);
const publicDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
mkdirSync(publicDir, { recursive: true });
copyFileSync(src, join(publicDir, 'maplibre-gl-worker.mjs'));
console.log('Copied maplibre-gl-worker.mjs to public/');
