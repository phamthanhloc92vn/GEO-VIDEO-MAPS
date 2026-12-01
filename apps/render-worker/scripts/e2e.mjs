// End-to-end render check (NOT part of `npm test`). Needs: `npm run build`, Internet, ffmpeg/ffprobe.
// Usage: npm run e2e -w @geovideo/render-worker   (optional env E2E_CONCURRENCY=N)
/* global console, process */
import { execFile } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { exampleSpec } from '@geovideo/scene-spec';
import {
  defaultConcurrency,
  formatProgressLine,
  makeGlobeOnlySpec,
  probeVideo,
  renderVideo,
} from '../dist/index.js';

const execFileAsync = promisify(execFile);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'out');
const framesDir = join(outDir, 'frames');
mkdirSync(framesDir, { recursive: true });

const concurrency = process.env.E2E_CONCURRENCY
  ? Number(process.env.E2E_CONCURRENCY)
  : defaultConcurrency();
console.log(`concurrency = ${concurrency}`);

let failed = false;
function check(label, ok, detail) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}: ${detail}`);
  if (!ok) failed = true;
}

async function run(name, spec, compositionId, file, expectedSec) {
  console.log(`\n== ${name} ==`);
  const outPath = join(outDir, file);
  let lastKey = '';
  const result = await renderVideo({
    spec,
    outPath,
    compositionId,
    concurrency,
    onProgress: (p) => {
      const key = `${p.stage}:${Math.floor(p.progress * 10)}`;
      if (key !== lastKey) {
        lastKey = key;
        console.log('  ' + formatProgressLine(p));
      }
    },
  });
  console.log(
    `  rendered ${result.totalFrames} frames in ${(result.elapsedMs / 1000).toFixed(1)}s, ` +
      `${(result.sizeBytes / 1024 / 1024).toFixed(2)} MB`,
  );
  const probe = await probeVideo(outPath);
  console.log('  ffprobe:', JSON.stringify(probe));
  check(
    'resolution',
    probe.width === 1920 && probe.height === 1080,
    `${probe.width}x${probe.height}`,
  );
  check('fps', Math.abs(probe.fps - 30) < 0.01, String(probe.fps));
  check(
    'duration',
    Math.abs(probe.durationSec - expectedSec) <= 0.1,
    `${probe.durationSec.toFixed(3)}s (expected ${expectedSec}s +-0.1)`,
  );
  check('codec', probe.codec === 'h264', probe.codec);
  return outPath;
}

async function extractFrames(videoPath, seconds) {
  for (const s of seconds) {
    const target = join(framesDir, `real-estate-${String(s).padStart(2, '0')}s.png`);
    await execFileAsync('ffmpeg', [
      '-y',
      '-v',
      'error',
      '-ss',
      String(s),
      '-i',
      videoPath,
      '-frames:v',
      '1',
      target,
    ]);
    console.log(`  frame @${s}s -> ${target}`);
  }
}

await run('GlobeZoomOnly (8s)', makeGlobeOnlySpec(), 'GlobeZoomOnly', 'globe.mp4', 8);
const full = await run(
  'RealEstateVideo example (48s)',
  exampleSpec,
  'RealEstateVideo',
  'real-estate-example.mp4',
  48,
);
console.log('\n== frames ==');
await extractFrames(full, [1, 7, 20, 47]);

console.log(failed ? '\nE2E: FAIL' : '\nE2E: PASS');
process.exit(failed ? 1 : 0);
