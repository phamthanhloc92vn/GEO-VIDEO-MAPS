// Generates the royalty-free sample background music `public/sample/nhac-nen.m4a`.
// 100% synthetic (ffmpeg `aevalsrc` sine voices) so it carries no licence at all: free to use,
// ship and replace. Needs ffmpeg on PATH. Usage: node scripts/make-sample-music.mjs [outFile]
//
// Recipe: a slow I - vi - IV - V (Cmaj7 - Am7 - Fmaj7 - G6) pad, two passes, 7.5 s per chord.
//  - each chord = 4 soft voices (fundamental + faint 2nd/3rd harmonic, slow tremolo) with a
//    +-0.15 % detune between the left and the right channel (cheap stereo chorus), sin^2 attack and
//    release of 3 s so the chords melt into each other, plus a pure sine bass note;
//  - a sparse pentatonic "bell" (two plucks per chord, exponential decay) on top;
//  - low-pass 2.4 kHz + 3-tap echo (small-room reverb feel), loudnorm to -18 LUFS (TP -2 dBTP),
//    2 s fade in, 4 s fade out, 60 s, AAC 128 kbps stereo (~1 MB).
/* global console, process */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const outFile = resolve(process.argv[2] ?? join(here, '..', 'public', 'sample', 'nhac-nen.m4a'));

const SAMPLE_RATE = 44100;
const TOTAL_SEC = 60;
const CHORD_SEC = 7.5;
const CHORD_LEN = 9; // 7.5 s + 1.5 s overlap with the next chord
const ATTACK = 3;
const RELEASE = 3;

const chords = [
  { pad: [130.81, 196.0, 246.94, 329.63], bass: 65.41, bells: [659.25, 783.99] }, // Cmaj7
  { pad: [110.0, 164.81, 196.0, 261.63], bass: 55.0, bells: [523.25, 659.25] }, // Am7
  { pad: [174.61, 220.0, 261.63, 329.63], bass: 87.31, bells: [880.0, 659.25] }, // Fmaj7
  { pad: [196.0, 246.94, 293.66, 329.63], bass: 98.0, bells: [587.33, 783.99] }, // G6
];
const progression = [...chords, ...chords];

const f3 = (n) => n.toFixed(4);
const ramp = (len) =>
  `pow(sin(PI/2*clip(t/${ATTACK},0,1)),2)*pow(sin(PI/2*clip((${len}-t)/${RELEASE},0,1)),2)`;

/** One stereo pad voice: left/right detuned, harmonics, slow tremolo. */
function voice(freq, phase) {
  const side = (detune) => {
    const f = f3(freq * detune);
    return (
      `(sin(2*PI*${f}*t)+0.18*sin(4*PI*${f}*t)+0.06*sin(6*PI*${f}*t))` +
      `*(1+0.12*sin(2*PI*0.17*t+${f3(phase)}))`
    );
  };
  return [side(0.9985), side(1.0015)];
}

const lines = [];
const labels = [];
let n = 0;

function pushSource(expr, durationSec, delaySec, gain) {
  const label = `s${n++}`;
  const ms = Math.round(delaySec * 1000);
  lines.push(
    `aevalsrc=exprs='${expr[0]}|${expr[1]}':d=${durationSec}:s=${SAMPLE_RATE},` +
      `volume=${gain},adelay=${ms}|${ms}[${label}]`,
  );
  labels.push(`[${label}]`);
}

progression.forEach((chord, i) => {
  const start = i * CHORD_SEC;
  const env = ramp(CHORD_LEN);
  const padL = [];
  const padR = [];
  chord.pad.forEach((freq, k) => {
    const [l, r] = voice(freq, k * 1.7 + i * 0.9);
    padL.push(l);
    padR.push(r);
  });
  pushSource([`(${padL.join('+')})*${env}`, `(${padR.join('+')})*${env}`], CHORD_LEN, start, 0.075);
  const bass = `sin(2*PI*${f3(chord.bass)}*t)*${env}`;
  pushSource([bass, bass], CHORD_LEN, start, 0.17);
  // two bell plucks per chord
  chord.bells.forEach((freq, b) => {
    const at = start + (b === 0 ? 1.2 : 4.4);
    const bell =
      `(sin(2*PI*${f3(freq)}*t)+0.22*sin(4*PI*${f3(freq)}*t)+0.07*sin(6*PI*${f3(freq * 1.002)}*t))` +
      `*exp(-1.3*t)*min(1,t/0.03)`;
    pushSource([bell, bell], 4.5, at, 0.1 + (i % 2) * 0.02);
  });
});

lines.push(
  `${labels.join('')}amix=inputs=${labels.length}:normalize=0:duration=longest,` +
    `atrim=0:${TOTAL_SEC},asetpts=PTS-STARTPTS,` +
    `lowpass=f=2400,` +
    `aecho=0.8:0.6:70|140|230:0.35|0.25|0.15,` +
    `loudnorm=I=-18:TP=-2:LRA=7,aresample=${SAMPLE_RATE},` +
    `afade=t=in:st=0:d=2,afade=t=out:st=${TOTAL_SEC - 4}:d=4,` +
    `aformat=sample_fmts=fltp:channel_layouts=stereo[out]`,
);

const scriptPath = join(mkdtempSync(join(tmpdir(), 'geovideo-music-')), 'filter.txt');
writeFileSync(scriptPath, lines.join(';\n'));

const args = [
  '-y',
  '-v',
  'error',
  '-/filter_complex',
  scriptPath,
  '-map',
  '[out]',
  '-t',
  String(TOTAL_SEC),
  '-c:a',
  'aac',
  '-b:a',
  '128k',
  '-movflags',
  '+faststart',
  outFile,
];
console.log(`ffmpeg ${args.join(' ')}`);
const result = spawnSync('ffmpeg', args, { stdio: 'inherit' });
if (result.status !== 0) {
  console.error('ffmpeg failed (is it on PATH?)');
  process.exit(result.status ?? 1);
}
console.log(`Wrote ${outFile}`);
