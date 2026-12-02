// End-to-end render check (NOT part of `npm test`). Needs: `npm run build`, Internet, ffmpeg/ffprobe.
// Usage: npm run e2e -w @geovideo/render-worker   (optional env E2E_CONCURRENCY=N)
/* global console, process */
import { execFile } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { readFileSync } from 'node:fs';
import { exampleSpec, getSceneTimeline, getTotalDurationSec } from '@geovideo/scene-spec';
import { getSubtitleCues, parseSrt } from '@geovideo/voiceover/subtitles';
import {
  defaultConcurrency,
  formatProgressLine,
  makeConnectivityOnlySpec,
  makeGlobeOnlySpec,
  makeLocationOnlySpec,
  prepareVoiceover,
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
const results = [];
function check(label, ok, detail) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}: ${detail}`);
  if (!ok) failed = true;
}

async function run(name, spec, compositionId, file, expectedSec, expectAudio = false, extra = {}) {
  console.log(`\n== ${name} ==`);
  const outPath = join(outDir, file);
  let lastKey = '';
  const result = await renderVideo({
    spec,
    outPath,
    compositionId,
    concurrency,
    ...extra,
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
  if (expectAudio) check('audio stream', probe.hasAudio === true, `hasAudio=${probe.hasAudio}`);
  results.push({
    name,
    frames: result.totalFrames,
    renderSec: result.elapsedMs / 1000,
    sizeMb: result.sizeBytes / 1024 / 1024,
    durationSec: probe.durationSec,
    audio: probe.hasAudio,
  });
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

async function extractLocationFrames(videoPath, durationSec, fractions) {
  for (const f of fractions) {
    // 0.99 -> last-but-one frame region; stay strictly inside the video
    const t = Math.min(durationSec - 0.05, durationSec * f);
    const target = join(
      framesDir,
      `location-${String(Math.round(f * 100)).padStart(2, '0')}pct.png`,
    );
    await execFileAsync('ffmpeg', [
      '-y',
      '-v',
      'error',
      '-ss',
      t.toFixed(3),
      '-i',
      videoPath,
      '-frames:v',
      '1',
      target,
    ]);
    console.log(`  frame @${t.toFixed(2)}s -> ${target}`);
  }
}

/** One PNG from the middle of each scene (times from getSceneTimeline): out/frames/scene-<id>.png */
async function extractSceneMiddleFrames(videoPath, spec) {
  for (const t of getSceneTimeline(spec)) {
    const mid = (t.startSec + t.endSec) / 2;
    const target = join(framesDir, `scene-${t.sceneId}.png`);
    await execFileAsync('ffmpeg', [
      '-y',
      '-v',
      'error',
      '-ss',
      mid.toFixed(3),
      '-i',
      videoPath,
      '-frames:v',
      '1',
      target,
    ]);
    console.log(`  scene ${t.sceneId} @${mid.toFixed(2)}s -> ${target}`);
  }
}

async function extractSceneFrames(videoPath, durationSec, fractions, prefix) {
  for (const f of fractions) {
    const t = Math.min(durationSec - 0.05, durationSec * f);
    const target = join(
      framesDir,
      `${prefix}-${String(Math.round(f * 100)).padStart(2, '0')}pct.png`,
    );
    await execFileAsync('ffmpeg', [
      '-y',
      '-v',
      'error',
      '-ss',
      t.toFixed(3),
      '-i',
      videoPath,
      '-frames:v',
      '1',
      target,
    ]);
    console.log(`  frame @${t.toFixed(2)}s -> ${target}`);
  }
}

await run('GlobeZoomOnly (8s)', makeGlobeOnlySpec(), 'GlobeZoomOnly', 'globe.mp4', 8);
const full = await run(
  'RealEstateVideo example (53s)',
  exampleSpec,
  'RealEstateVideo',
  'real-estate-example.mp4',
  53,
  true,
);
console.log('\n== RealEstateVideo: one frame from the middle of every scene ==');
await extractSceneMiddleFrames(full, exampleSpec);
console.log('\n== frames ==');
const location = await run(
  'LocationOnly (9s)',
  makeLocationOnlySpec(),
  'LocationOnly',
  'location.mp4',
  9,
);
console.log('\n== location frames ==');
await extractLocationFrames(location, 9, [0.1, 0.4, 0.7, 0.99]);
await extractFrames(full, [1, 7, 20, 47]);

const connectivity = await run(
  'ConnectivityOnly (12s)',
  makeConnectivityOnlySpec(),
  'ConnectivityOnly',
  'connectivity.mp4',
  12,
);
console.log('\n== connectivity frames ==');
await extractSceneFrames(connectivity, 12, [0.1, 0.35, 0.6, 0.85, 0.99], 'connectivity');

// ---------------------------------------------------------------------------------------------
// RealEstateVideo WITH Piper voice-over + subtitles (needs `npm run setup:piper`)
// ---------------------------------------------------------------------------------------------
console.log('\n== voice-over: expected total duration (clips are cached after the first run) ==');
const prepared = await prepareVoiceover(exampleSpec);
const expectedVoiceSec = getTotalDurationSec(prepared.spec);
console.log(
  `  scenes extended: ${prepared.result.changes.map((c) => `${c.sceneId} ${c.fromSec}->${c.toSec}`).join(', ') || 'none'}; total ${expectedVoiceSec.toFixed(2)}s`,
);
const voiceVideo = await run(
  'RealEstateVideo + Piper voice-over',
  exampleSpec,
  'RealEstateVideo',
  'real-estate-voice.mp4',
  expectedVoiceSec,
  true,
  { voiceover: true },
);
{
  const srtPath = join(outDir, 'real-estate-voice.srt');
  const srtText = readFileSync(srtPath, 'utf8');
  const cues = parseSrt(srtText);
  check('SRT parses', cues.length > 0, `${cues.length} cues`);
  check(
    'SRT times are ordered and inside the video',
    cues.every((c) => c.endSec > c.startSec && c.endSec <= expectedVoiceSec + 0.05) &&
      cues.every((c, i) => i === 0 || c.startSec >= cues[i - 1].startSec),
    `last cue ends ${cues.at(-1).endSec.toFixed(2)}s`,
  );
  check(
    'SRT carries the CC BY credit',
    /CC BY 4\.0/.test(srtText),
    'Giọng đọc: Piper TTS - VAIS-1000',
  );

  // loudness of the final mix: about -16 LUFS integrated, true peak <= -1 dBTP
  const { stderr } = await execFileAsync(
    'ffmpeg',
    [
      '-hide_banner',
      '-nostats',
      '-i',
      voiceVideo,
      '-vn',
      '-af',
      'ebur128=peak=true',
      '-f',
      'null',
      '-',
    ],
    { maxBuffer: 64 * 1024 * 1024 },
  ).catch((e) => e);
  // ebur128 prints running values for every block, then a summary: take the LAST match of each
  const last = (re) => [...(stderr ?? '').matchAll(re)].at(-1)?.[1];
  const lufs = Number(last(/I:\s+(-?[\d.]+) LUFS/g));
  const tp = Number(last(/Peak:\s+(-?[\d.]+) dBFS/g));
  check('integrated loudness ~ -16 LUFS (-18..-14)', lufs >= -18 && lufs <= -14, `${lufs} LUFS`);
  check('true peak <= -1 dBTP', tp <= -1, `${tp} dBTP`);

  // one frame in the middle of the first cue of every narrated scene (subtitles are on screen)
  console.log('\n== frames with subtitles ==');
  const seen = new Set();
  for (const cue of getSubtitleCues(prepared.spec)) {
    if (seen.has(cue.sceneId)) continue;
    seen.add(cue.sceneId);
    const t = (cue.startSec + cue.endSec) / 2;
    const target = join(framesDir, `voice-${cue.sceneId}.png`);
    await execFileAsync('ffmpeg', [
      '-y',
      '-v',
      'error',
      '-ss',
      t.toFixed(3),
      '-i',
      voiceVideo,
      '-frames:v',
      '1',
      target,
    ]);
    console.log(
      `  ${cue.sceneId} @${t.toFixed(2)}s "${cue.text.replace(/\n/g, ' / ')}" -> ${target}`,
    );
  }
  check('subtitle frames extracted', seen.size >= 5, `${seen.size} scenes`);
}

console.log('\n== summary ==');
console.log('| composition | frames | render (s) | size (MB) | duration (s) | audio |');
console.log('|---|---|---|---|---|---|');
for (const r of results) {
  console.log(
    `| ${r.name} | ${r.frames} | ${r.renderSec.toFixed(1)} | ${r.sizeMb.toFixed(1)} | ${r.durationSec.toFixed(2)} | ${r.audio ? 'yes' : 'no'} |`,
  );
}
console.log(failed ? '\nE2E: FAIL' : '\nE2E: PASS');
process.exit(failed ? 1 : 0);
