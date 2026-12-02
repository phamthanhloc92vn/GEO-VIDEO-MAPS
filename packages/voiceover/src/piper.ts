import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLIP_PIPELINE_VERSION, finalizeClip, probeDurationSec } from './ffmpeg.js';
import type { FfmpegOptions } from './ffmpeg.js';
import { VoiceoverError } from './errors.js';
import { runCommand } from './process.js';
import type { CommandRunner } from './process.js';
import type { SynthOptions, SynthRequest, SynthResult, TtsProvider } from './provider.js';

/** Default voice (Hugging Face rhasspy/piper-voices vi/vi_VN/vais1000/medium, CC BY 4.0). */
export const DEFAULT_PIPER_VOICE = 'vi_VN-vais1000-medium';

/** Attribution required by the voice licence (CC BY 4.0, dataset VAIS-1000). */
export const PIPER_CREDIT = 'Giọng đọc: Piper TTS – VAIS-1000 (CC BY 4.0)';

const SETUP_HINT = 'chạy `npm run setup:piper`';

/** `<repo>/tools/piper` (this file is packages/voiceover/{src,dist}/piper.*). */
export const DEFAULT_PIPER_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  'tools',
  'piper',
);

export interface PiperPaths {
  piperPath: string;
  modelPath: string;
  configPath: string;
}

export interface PiperPathOptions {
  piperPath?: string | undefined;
  modelPath?: string | undefined;
  configPath?: string | undefined;
  /** Directory holding `<voice>.onnx` files (default tools/piper/voices). */
  voicesDir?: string | undefined;
  env?: Record<string, string | undefined> | undefined;
  fileExists?: ((path: string) => boolean) | undefined;
}

/**
 * Resolves the Piper binary / model / config: explicit option > env PIPER_PATH, PIPER_MODEL,
 * PIPER_CONFIG > the files under tools/piper (voice name selects `<voice>.onnx`; the
 * `.compat.onnx.json` config made by setup:piper is preferred over the raw Hugging Face one,
 * which the 2023.11.14-2 binary cannot load).
 */
export function resolvePiperPaths(
  voice: string = DEFAULT_PIPER_VOICE,
  options: PiperPathOptions = {},
): PiperPaths {
  const env = options.env ?? process.env;
  const exists = options.fileExists ?? existsSync;
  const voicesDir = options.voicesDir ?? join(DEFAULT_PIPER_DIR, 'voices');
  const binary = process.platform === 'win32' ? 'piper.exe' : 'piper';
  const piperPath =
    options.piperPath ?? env['PIPER_PATH'] ?? join(DEFAULT_PIPER_DIR, 'piper', binary);
  const modelPath = options.modelPath ?? env['PIPER_MODEL'] ?? join(voicesDir, `${voice}.onnx`);
  const compat = join(voicesDir, `${voice}.compat.onnx.json`);
  const configPath =
    options.configPath ?? env['PIPER_CONFIG'] ?? (exists(compat) ? compat : `${modelPath}.json`);
  return { piperPath, modelPath, configPath };
}

/** Throws VoiceoverError('piper-missing') naming what is missing and how to fix it. */
export function assertPiperFiles(
  paths: PiperPaths,
  exists: (path: string) => boolean = existsSync,
): void {
  const missing = (
    [
      ['Piper', paths.piperPath],
      ['model giọng', paths.modelPath],
      ['cấu hình giọng', paths.configPath],
    ] as const
  ).filter(([, p]) => !exists(p));
  if (missing.length > 0) {
    throw new VoiceoverError(
      'piper-missing',
      `Thiếu ${missing.map(([n, p]) => `${n} (${p})`).join(', ')}. Hãy ${SETUP_HINT} ` +
        `(hoặc đặt PIPER_PATH / PIPER_MODEL / PIPER_CONFIG).`,
    );
  }
}

export interface PiperSynthesizeOptions extends PiperPaths {
  /** Piper --length_scale (1 = normal, > 1 slower). */
  lengthScale?: number | undefined;
  /** Piper --sentence_silence: seconds of silence after each sentence (default 0.2). */
  sentenceSilence?: number | undefined;
  /** Raw Piper output (WAV, 22,050 Hz mono, peaks at 0 dBFS). */
  outWav: string;
  /** If set, the raw WAV is trimmed + loudness-normalized into this file (.m4a or .wav). */
  outFile?: string | undefined;
  runner?: CommandRunner | undefined;
  fileExists?: ((path: string) => boolean) | undefined;
  /** Kill Piper after this long (default 60 s). */
  timeoutMs?: number | undefined;
  ffmpeg?: FfmpegOptions | undefined;
  /** Delete `outWav` once `outFile` is made (default true). */
  cleanup?: boolean | undefined;
}

/**
 * Runs Piper for one text (UTF-8 on stdin, no shell) and, when `outFile` is given, loudness-
 * normalizes the result with ffmpeg. Returns the final file and its duration.
 * Errors: missing files / non-zero exit / no output / timeout -> VoiceoverError.
 */
export async function synthesize(
  text: string,
  options: PiperSynthesizeOptions,
): Promise<SynthResult> {
  const run = options.runner ?? runCommand;
  const exists = options.fileExists ?? existsSync;
  assertPiperFiles(options, exists);
  const spoken = text.replace(/\s+/gu, ' ').trim();
  if (!spoken) throw new VoiceoverError('piper-failed', 'Không có chữ để đọc (văn bản rỗng)');

  const args = ['-m', options.modelPath, '-c', options.configPath, '-f', options.outWav];
  if (options.lengthScale !== undefined) args.push('--length_scale', String(options.lengthScale));
  if (options.sentenceSilence !== undefined) {
    args.push('--sentence_silence', String(options.sentenceSilence));
  }
  const res = await run(options.piperPath, args, {
    input: `${spoken}\n`,
    timeoutMs: options.timeoutMs ?? 60_000,
    cwd: dirname(options.piperPath),
  });
  if (res.code !== 0) {
    throw new VoiceoverError(
      'piper-failed',
      `Piper lỗi (mã ${res.code}): ${res.stderr.trim().split('\n').slice(-3).join(' | ')}`,
    );
  }
  if (!exists(options.outWav)) {
    throw new VoiceoverError('piper-failed', 'Piper chạy xong nhưng không tạo ra file WAV');
  }
  const ffmpegOptions: FfmpegOptions = { ...options.ffmpeg, runner: options.runner };
  if (!options.outFile) {
    return {
      file: options.outWav,
      durationSec: await probeDurationSec(options.outWav, ffmpegOptions),
    };
  }
  await finalizeClip(options.outWav, options.outFile, ffmpegOptions);
  if (options.cleanup !== false) await rm(options.outWav, { force: true });
  return {
    file: options.outFile,
    durationSec: await probeDurationSec(options.outFile, ffmpegOptions),
  };
}

export interface PiperProviderOptions extends PiperPathOptions {
  runner?: CommandRunner | undefined;
  ffmpeg?: FfmpegOptions | undefined;
  /** Seconds of silence after each sentence (default 0.25). */
  sentenceSilence?: number | undefined;
  /** Checked at creation: throws right away when Piper / the voice files are missing. */
  verifyFiles?: boolean | undefined;
}

/** The Piper implementation of TtsProvider. */
export function createPiperProvider(options: PiperProviderOptions = {}): TtsProvider {
  const sentenceSilence = options.sentenceSilence ?? 0.25;
  const exists = options.fileExists ?? existsSync;
  if (options.verifyFiles !== false) {
    assertPiperFiles(resolvePiperPaths(DEFAULT_PIPER_VOICE, options), exists);
  }
  return {
    id: 'piper',
    defaultVoice: DEFAULT_PIPER_VOICE,
    credit: PIPER_CREDIT,
    cacheKey(text: string, opts: SynthOptions): string {
      return JSON.stringify([
        'piper',
        CLIP_PIPELINE_VERSION,
        opts.voice,
        opts.lengthScale ?? 1,
        sentenceSilence,
        text,
      ]);
    },
    async synthesize(text: string, request: SynthRequest): Promise<SynthResult> {
      const paths = resolvePiperPaths(request.voice, options);
      return synthesize(text, {
        ...paths,
        lengthScale: request.lengthScale,
        sentenceSilence,
        outWav: `${request.outFile}.raw.wav`,
        outFile: request.outFile,
        runner: options.runner,
        fileExists: exists,
        ffmpeg: options.ffmpeg,
      });
    },
  };
}
