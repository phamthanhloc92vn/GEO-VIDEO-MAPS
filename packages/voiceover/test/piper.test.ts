import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  TARGET_LUFS,
  VoiceoverError,
  assertPiperFiles,
  createPiperProvider,
  parseLoudnormJson,
  probeDurationSec,
  resolvePiperPaths,
  runCommand,
  synthesize,
} from '../src/index.js';
import type { CommandRunner, RunResult } from '../src/index.js';

const LOUDNORM_JSON = `
[Parsed_loudnorm_3 @ 000001]
{
	"input_i" : "-20.31",
	"input_tp" : "0.00",
	"input_lra" : "3.10",
	"input_thresh" : "-30.9",
	"output_i" : "-16.0",
	"output_tp" : "-1.5",
	"output_lra" : "2.5",
	"output_thresh" : "-26.6",
	"normalization_type" : "dynamic",
	"target_offset" : "0.12"
}`;

interface Call {
  command: string;
  args: readonly string[];
  input?: string | undefined;
  cwd?: string | undefined;
  timeoutMs?: number | undefined;
}

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'vo-piper-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A runner that fakes piper (writes the wav), ffmpeg (writes the output) and ffprobe. */
function fakeRunner(calls: Call[], overrides: { piper?: Partial<RunResult> } = {}): CommandRunner {
  return async (command, args, options) => {
    calls.push({
      command,
      args,
      input: options?.input,
      cwd: options?.cwd,
      timeoutMs: options?.timeoutMs,
    });
    const ok: RunResult = { code: 0, stdout: '', stderr: '' };
    if (command.includes('piper')) {
      if (!overrides.piper) await writeFile(args[args.indexOf('-f') + 1]!, 'RIFF');
      return { ...ok, ...overrides.piper };
    }
    if (command === 'ffprobe') return { ...ok, stdout: '3.25\n' };
    if (command === 'ffmpeg') {
      const out = args.at(-1)!;
      if (out !== '-') await writeFile(out, 'm4a');
      return { ...ok, stderr: LOUDNORM_JSON };
    }
    throw new Error(`unexpected command ${command}`);
  };
}

const paths = (d: string) => ({
  piperPath: join(d, 'piper.exe'),
  modelPath: join(d, 'v.onnx'),
  configPath: join(d, 'v.onnx.json'),
});

async function makeFiles(d: string) {
  for (const p of Object.values(paths(d))) await writeFile(p, 'x');
}

describe('resolvePiperPaths', () => {
  it('prefers explicit options, then env, then the tools/piper defaults', () => {
    const fileExists = () => false;
    const explicit = resolvePiperPaths('v', { piperPath: 'a', modelPath: 'b', configPath: 'c' });
    expect(explicit).toEqual({ piperPath: 'a', modelPath: 'b', configPath: 'c' });

    const env = resolvePiperPaths('v', {
      env: { PIPER_PATH: 'e1', PIPER_MODEL: 'e2', PIPER_CONFIG: 'e3' },
    });
    expect(env).toEqual({ piperPath: 'e1', modelPath: 'e2', configPath: 'e3' });

    const defaults = resolvePiperPaths('vi_VN-vais1000-medium', { env: {}, fileExists });
    expect(defaults.piperPath).toMatch(/tools[\\/]piper[\\/]piper[\\/]piper(\.exe)?$/);
    expect(defaults.modelPath).toMatch(/voices[\\/]vi_VN-vais1000-medium\.onnx$/);
    expect(defaults.configPath).toMatch(/vi_VN-vais1000-medium\.onnx\.json$/);
  });

  it('uses the .compat.onnx.json config when it exists', () => {
    const p = resolvePiperPaths('vi_VN-vais1000-medium', { env: {}, fileExists: () => true });
    expect(p.configPath).toMatch(/vi_VN-vais1000-medium\.compat\.onnx\.json$/);
  });
});

describe('assertPiperFiles', () => {
  it('names what is missing and points to setup:piper', () => {
    expect(() => assertPiperFiles(paths('/nope'), () => false)).toThrowError(/npm run setup:piper/);
    try {
      assertPiperFiles(paths('/nope'), (p) => p.endsWith('.onnx'));
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(VoiceoverError);
      expect((e as VoiceoverError).code).toBe('piper-missing');
      expect((e as Error).message).toContain('Piper');
      expect((e as Error).message).not.toContain('model giọng');
    }
  });

  it('createPiperProvider fails early (verifyFiles) with the same hint', () => {
    expect(() => createPiperProvider({ ...paths('/nope'), fileExists: () => false })).toThrowError(
      /setup:piper/,
    );
    expect(() =>
      createPiperProvider({ ...paths('/nope'), fileExists: () => false, verifyFiles: false }),
    ).not.toThrow();
  });
});

describe('synthesize (fake runner)', () => {
  it('passes UTF-8 text on stdin and argv without a shell, then loudnorms to m4a', async () => {
    await makeFiles(dir);
    const calls: Call[] = [];
    const out = join(dir, 'clip.m4a');
    const res = await synthesize('  Xin chào\nbạn  ', {
      ...paths(dir),
      lengthScale: 1.1,
      sentenceSilence: 0.3,
      outWav: join(dir, 'raw.wav'),
      outFile: out,
      runner: fakeRunner(calls),
    });
    expect(res).toEqual({ file: out, durationSec: 3.25 });

    const piper = calls[0]!;
    expect(piper.input).toBe('Xin chào bạn\n');
    expect(piper.args).toEqual([
      '-m',
      paths(dir).modelPath,
      '-c',
      paths(dir).configPath,
      '-f',
      join(dir, 'raw.wav'),
      '--length_scale',
      '1.1',
      '--sentence_silence',
      '0.3',
    ]);
    expect(piper.cwd).toBe(dir);

    // two ffmpeg passes (measure, then linear normalize) + one ffprobe
    const ffmpeg = calls.filter((c) => c.command === 'ffmpeg');
    expect(ffmpeg).toHaveLength(2);
    expect(ffmpeg[0]!.args.join(' ')).toContain(
      `loudnorm=I=${TARGET_LUFS}:TP=-1.5:LRA=11:print_format=json`,
    );
    const second = ffmpeg[1]!.args.join(' ');
    expect(second).toContain('measured_I=-20.31');
    expect(second).toContain('linear=true');
    expect(second).toContain('-c:a aac');
    expect(calls.at(-1)!.command).toBe('ffprobe');
  });

  it('uses pcm for a .wav output and returns the raw file when no outFile is given', async () => {
    await makeFiles(dir);
    const calls: Call[] = [];
    await synthesize('Xin chào', {
      ...paths(dir),
      outWav: join(dir, 'raw.wav'),
      outFile: join(dir, 'final.wav'),
      runner: fakeRunner(calls),
    });
    expect(calls.some((c) => c.args.includes('pcm_s16le'))).toBe(true);

    const raw = await synthesize('Xin chào', {
      ...paths(dir),
      outWav: join(dir, 'raw2.wav'),
      runner: fakeRunner([]),
    });
    expect(raw.file).toBe(join(dir, 'raw2.wav'));
  });

  it('fails on a non-zero exit code, showing the last stderr lines', async () => {
    await makeFiles(dir);
    const runner = fakeRunner([], { piper: { code: 3, stderr: 'a\nb\nboom' } });
    await expect(
      synthesize('Xin chào', { ...paths(dir), outWav: join(dir, 'r.wav'), runner }),
    ).rejects.toMatchObject({ code: 'piper-failed', message: expect.stringContaining('boom') });
  });

  it('fails when piper exits 0 but writes no wav', async () => {
    await makeFiles(dir);
    const runner: CommandRunner = async () => ({ code: 0, stdout: '', stderr: '' });
    await expect(
      synthesize('Xin chào', { ...paths(dir), outWav: join(dir, 'none.wav'), runner }),
    ).rejects.toMatchObject({ code: 'piper-failed' });
  });

  it('rejects empty text and missing files before running anything', async () => {
    await makeFiles(dir);
    const calls: Call[] = [];
    await expect(
      synthesize('   ', { ...paths(dir), outWav: 'x.wav', runner: fakeRunner(calls) }),
    ).rejects.toMatchObject({ code: 'piper-failed' });
    await expect(
      synthesize('a', { ...paths('/nope'), outWav: 'x.wav', runner: fakeRunner(calls) }),
    ).rejects.toMatchObject({ code: 'piper-missing' });
    expect(calls).toHaveLength(0);
  });

  it('propagates timeouts and spawn failures from the runner', async () => {
    await makeFiles(dir);
    const timeout: CommandRunner = async () => {
      throw new VoiceoverError('timeout', 'quá lâu');
    };
    await expect(
      synthesize('a', { ...paths(dir), outWav: join(dir, 'r.wav'), runner: timeout }),
    ).rejects.toMatchObject({ code: 'timeout' });
  });

  it('passes the timeout to the runner (60 s default)', async () => {
    await makeFiles(dir);
    const calls: Call[] = [];
    await synthesize('a', { ...paths(dir), outWav: join(dir, 'r.wav'), runner: fakeRunner(calls) });
    expect(calls[0]!.timeoutMs).toBe(60_000);
  });
});

describe('createPiperProvider', () => {
  it('has a stable, voice/speed/text sensitive cacheKey and the CC BY credit', () => {
    const p = createPiperProvider({ ...paths('/x'), verifyFiles: false });
    expect(p.id).toBe('piper');
    expect(p.credit).toContain('CC BY 4.0');
    const a = p.cacheKey('xin chào', { voice: 'v' });
    expect(p.cacheKey('xin chào', { voice: 'v' })).toBe(a);
    expect(p.cacheKey('xin chào', { voice: 'v', lengthScale: 1 })).toBe(a);
    expect(p.cacheKey('xin chào', { voice: 'v', lengthScale: 1.2 })).not.toBe(a);
    expect(p.cacheKey('xin chào!', { voice: 'v' })).not.toBe(a);
    expect(p.cacheKey('xin chào', { voice: 'w' })).not.toBe(a);
  });

  it('synthesizes through the runner into the requested file', async () => {
    await makeFiles(dir);
    const calls: Call[] = [];
    const p = createPiperProvider({ ...paths(dir), runner: fakeRunner(calls) });
    const out = join(dir, 'o.m4a');
    const res = await p.synthesize('Xin chào.', { voice: 'v', lengthScale: 1.2, outFile: out });
    expect(res.file).toBe(out);
    expect(res.durationSec).toBe(3.25);
    expect(calls[0]!.args).toContain('1.2');
  });
});

describe('ffmpeg helpers', () => {
  it('parseLoudnormJson reads the trailing JSON block and rejects silence', () => {
    expect(parseLoudnormJson(LOUDNORM_JSON).input_i).toBe('-20.31');
    expect(() => parseLoudnormJson('nothing here')).toThrowError(/loudnorm/);
    expect(() => parseLoudnormJson('{"input_i":"-inf"}')).toThrowError(/im lặng/);
  });

  it('probeDurationSec parses ffprobe output and fails on garbage', async () => {
    const ok: CommandRunner = async () => ({ code: 0, stdout: '4.5\n', stderr: '' });
    expect(await probeDurationSec('a.m4a', { runner: ok })).toBe(4.5);
    const bad: CommandRunner = async () => ({ code: 1, stdout: '', stderr: 'no such file' });
    await expect(probeDurationSec('a.m4a', { runner: bad })).rejects.toMatchObject({
      code: 'ffmpeg-failed',
    });
  });
});

describe('runCommand (real processes)', () => {
  it('writes stdin as UTF-8 and returns stdout, with no shell expansion of arguments', async () => {
    const res = await runCommand(
      process.execPath,
      [
        '-e',
        'let d="";process.stdin.setEncoding("utf8").on("data",c=>d+=c).on("end",()=>console.log(d+"|"+process.argv[1]))',
        '$HOME & echo hacked',
      ],
      { input: 'Chào bạn ✓' },
    );
    expect(res.code).toBe(0);
    expect(res.stdout.trim()).toBe('Chào bạn ✓|$HOME & echo hacked');
  });

  it('reports the exit code and stderr without throwing', async () => {
    const res = await runCommand(process.execPath, ['-e', 'console.error("bad");process.exit(7)']);
    expect(res.code).toBe(7);
    expect(res.stderr).toContain('bad');
  });

  it('rejects spawn-failed for a missing executable', async () => {
    await expect(runCommand('definitely-not-a-real-binary-xyz', [])).rejects.toMatchObject({
      code: 'spawn-failed',
    });
  });

  it('kills a process that exceeds the timeout', async () => {
    await expect(
      runCommand(process.execPath, ['-e', 'setTimeout(()=>{},10000)'], { timeoutMs: 200 }),
    ).rejects.toMatchObject({ code: 'timeout' });
  });
});
