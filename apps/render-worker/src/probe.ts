import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface VideoProbe {
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  codec: string;
  hasAudio: boolean;
}

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  duration?: string;
}

interface FfprobeJson {
  streams?: FfprobeStream[];
  format?: { duration?: string };
}

/** "30000/1001" -> 29.97; "30/1" -> 30; "0/0" -> 0. */
export function parseFrameRate(value: string | undefined): number {
  if (!value) return 0;
  const [num, den] = value.split('/').map(Number);
  if (num === undefined || Number.isNaN(num)) return 0;
  if (den === undefined) return num;
  return den === 0 || Number.isNaN(den) ? 0 : num / den;
}

/** Pure parser for `ffprobe -print_format json -show_streams -show_format` output. */
export function parseFfprobeOutput(json: unknown): VideoProbe {
  const data = json as FfprobeJson;
  const streams = data.streams ?? [];
  const video = streams.find((s) => s.codec_type === 'video');
  if (!video) throw new Error('ffprobe: no video stream found');
  const fps = parseFrameRate(video.avg_frame_rate) || parseFrameRate(video.r_frame_rate);
  const duration = Number(data.format?.duration ?? video.duration);
  return {
    durationSec: Number.isFinite(duration) ? duration : 0,
    width: video.width ?? 0,
    height: video.height ?? 0,
    fps,
    codec: video.codec_name ?? 'unknown',
    hasAudio: streams.some((s) => s.codec_type === 'audio'),
  };
}

/** Runs ffprobe (must be on PATH) and parses the result. */
export async function probeVideo(path: string): Promise<VideoProbe> {
  let stdout: string;
  try {
    ({ stdout } = await execFileAsync(
      'ffprobe',
      ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', path],
      { maxBuffer: 16 * 1024 * 1024 },
    ));
  } catch (error) {
    throw new Error(`ffprobe failed for "${path}": ${(error as Error).message}`, { cause: error });
  }
  return parseFfprobeOutput(JSON.parse(stdout));
}
