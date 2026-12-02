import { VoiceoverError } from './errors.js';
import { runCommand } from './process.js';
import type { CommandRunner } from './process.js';

/** Bump when the post-processing chain changes (part of every cache key). */
export const CLIP_PIPELINE_VERSION = 'v2';

/**
 * Loudness of each narration clip on its own. -15 LUFS (not -16) because the finished video
 * contains gaps between sentences where only the (quieter) music plays; measured on the example,
 * clips at -16 gave -17.2 LUFS integrated for the whole mix, -15 brings the mix to ~-16.
 */
export const TARGET_LUFS = -15;
export const TARGET_TRUE_PEAK = -1.5;

export interface FfmpegOptions {
  ffmpegPath?: string;
  ffprobePath?: string;
  runner?: CommandRunner;
  timeoutMs?: number;
}

/**
 * Trim leading and trailing silence: silenceremove only trims the START, so the trailing part is
 * trimmed by reversing the stream, trimming its start, and reversing back. Keeps 50 ms / 80 ms of
 * air so words are not clipped. Internal pauses are untouched.
 */
export const TRIM_FILTER =
  'silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.05,' +
  'areverse,' +
  'silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.08,' +
  'areverse';

interface LoudnormMeasure {
  input_i: string;
  input_tp: string;
  input_lra: string;
  input_thresh: string;
  target_offset: string;
}

/** Extracts the JSON object that loudnorm prints (last `{...}` block) from ffmpeg's stderr. */
export function parseLoudnormJson(stderr: string): LoudnormMeasure {
  const start = stderr.lastIndexOf('{');
  const end = stderr.lastIndexOf('}');
  if (start === -1 || end < start) {
    throw new VoiceoverError('ffmpeg-failed', 'ffmpeg loudnorm không in kết quả đo');
  }
  const json = JSON.parse(stderr.slice(start, end + 1)) as LoudnormMeasure;
  if (!Number.isFinite(Number(json.input_i))) {
    throw new VoiceoverError('ffmpeg-failed', 'Clip giọng đọc im lặng (không đo được độ lớn)');
  }
  return json;
}

async function ffmpeg(args: string[], options: FfmpegOptions): Promise<string> {
  const run = options.runner ?? runCommand;
  const res = await run(
    options.ffmpegPath ?? 'ffmpeg',
    ['-hide_banner', '-nostats', '-y', ...args],
    options.timeoutMs ? { timeoutMs: options.timeoutMs } : {},
  );
  if (res.code !== 0) {
    throw new VoiceoverError(
      'ffmpeg-failed',
      `ffmpeg lỗi (mã ${res.code}): ${res.stderr.trim().split('\n').slice(-3).join(' | ')}`,
    );
  }
  return res.stderr;
}

/**
 * Turns a raw engine output (wav/mp3) into the final clip: silence trimmed at both ends,
 * two-pass EBU R128 loudness normalization to TARGET_LUFS integrated / -1.5 dBTP, then AAC mono
 * 48 kHz in .m4a. Two passes (measure, then linear gain) stay accurate on 2-second clips, where
 * one-pass loudnorm falls back to dynamic mode and misses the target.
 */
export async function finalizeClip(
  inFile: string,
  outFile: string,
  options: FfmpegOptions = {},
): Promise<void> {
  const target = `I=${TARGET_LUFS}:TP=${TARGET_TRUE_PEAK}:LRA=11`;
  const pass1 = await ffmpeg(
    ['-i', inFile, '-af', `${TRIM_FILTER},loudnorm=${target}:print_format=json`, '-f', 'null', '-'],
    options,
  );
  const m = parseLoudnormJson(pass1);
  const measured =
    `measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:` +
    `measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`;
  await ffmpeg(
    [
      '-i',
      inFile,
      '-af',
      `${TRIM_FILTER},loudnorm=${target}:${measured}:print_format=summary`,
      '-ar',
      '48000',
      '-ac',
      '1',
      ...(outFile.toLowerCase().endsWith('.wav')
        ? ['-c:a', 'pcm_s16le']
        : ['-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart']),
      outFile,
    ],
    options,
  );
}

/** Duration in seconds of an audio file (ffprobe). */
export async function probeDurationSec(file: string, options: FfmpegOptions = {}): Promise<number> {
  const run = options.runner ?? runCommand;
  const res = await run(
    options.ffprobePath ?? 'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file],
    { timeoutMs: options.timeoutMs ?? 30_000 },
  );
  const sec = Number.parseFloat(res.stdout.trim());
  if (res.code !== 0 || !Number.isFinite(sec) || sec <= 0) {
    throw new VoiceoverError(
      'ffmpeg-failed',
      `ffprobe không đọc được thời lượng của ${file}: ${res.stderr.trim()}`,
    );
  }
  return sec;
}
