import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { afterAll, describe, expect, it } from 'vitest';

const script = join(import.meta.dirname, '..', 'scripts', 'package.mjs');
const tmp = mkdtempSync(join(tmpdir(), 'tts-pkg-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const run = (args: string[]) =>
  execFileSync(process.execPath, [script, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

function fail(args: string[]): string {
  try {
    run(args);
  } catch (error) {
    return String((error as { stderr?: string }).stderr);
  }
  throw new Error('expected the script to fail');
}

describe('scripts/package.mjs', () => {
  it('--handler-only bundles an importable handler and a zip', async () => {
    const out = join(tmp, 'handler-only');
    const log = run(['--handler-only', '--out', out]);
    expect(log).toMatch(/handler: /);
    const zip = unzipSync(readFileSync(join(out, 'tts-lambda.zip')));
    expect(Object.keys(zip)).toEqual(['index.mjs']);
    const mod = (await import(join(out, 'stage', 'index.mjs'))) as { handler: unknown };
    expect(typeof mod.handler).toBe('function');
    expect(readFileSync(join(out, 'ENV.txt'), 'utf8')).toMatch(
      /PIPER_PATH=\/var\/task\/bin\/piper\/piper/,
    );
  });

  it('assembles piper, voices and ffmpeg with executable modes and reports hashes', () => {
    const piper = join(tmp, 'piper-src');
    mkdirSync(join(piper, 'espeak-ng-data'), { recursive: true });
    writeFileSync(join(piper, 'piper'), 'ELF-fake');
    writeFileSync(join(piper, 'libpiper_phonemize.so.1'), 'lib');
    writeFileSync(join(piper, 'espeak-ng-data', 'voices'), 'data');
    const voices = join(tmp, 'voices-src');
    mkdirSync(voices);
    writeFileSync(join(voices, 'vi_VN-vais1000-medium.onnx'), 'not the real model');
    writeFileSync(join(voices, 'vi_VN-vais1000-medium.compat.onnx.json'), '{}');
    writeFileSync(join(tmp, 'ffmpeg'), 'ffmpeg-fake');
    writeFileSync(join(tmp, 'ffprobe'), 'ffprobe-fake');
    const common = [
      '--piper-dir',
      piper,
      '--voices-dir',
      voices,
      '--ffmpeg',
      join(tmp, 'ffmpeg'),
      '--ffprobe',
      join(tmp, 'ffprobe'),
    ];

    // the fake model must NOT match the pinned sha256 of the real one: the script refuses it
    const err = fail([...common, '--out', join(tmp, 'bad')]);
    expect(err).toMatch(/does not match the pinned value/);

    // other file names have no pinned hash: printed for pinning, package built
    writeFileSync(join(voices, 'vi_VN-vais1000-medium.onnx'), 'x');
    rmSync(join(voices, 'vi_VN-vais1000-medium.onnx'));
    writeFileSync(join(voices, 'other-voice.onnx'), 'model');
    const out = join(tmp, 'full');
    const log = run([...common, '--out', out]);
    expect(log).toMatch(/sha256 piper: [0-9a-f]{64}\s+NOT PINNED/);
    expect(log).toMatch(/sha256 other-voice\.onnx: [0-9a-f]{64}\s+NOT PINNED/);
    const zip = unzipSync(readFileSync(join(out, 'tts-lambda.zip')));
    expect(Object.keys(zip).sort()).toEqual([
      'bin/ffmpeg',
      'bin/ffprobe',
      'bin/piper/espeak-ng-data/voices',
      'bin/piper/libpiper_phonemize.so.1',
      'bin/piper/piper',
      'index.mjs',
      'voices/other-voice.onnx',
      'voices/vi_VN-vais1000-medium.compat.onnx.json',
    ]);
  });

  it('explains what is missing', () => {
    expect(fail(['--out', join(tmp, 'x')])).toMatch(
      /Missing folder of the extracted Piper release/,
    );
    expect(fail(['--piper-dir', tmp, '--out', join(tmp, 'x')])).toMatch(/no "piper" executable/);
  });
});
