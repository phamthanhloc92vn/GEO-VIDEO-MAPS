import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { CLIP_PIPELINE_VERSION, finalizeClip, probeDurationSec } from './ffmpeg.js';
import type { FfmpegOptions } from './ffmpeg.js';
import { VoiceoverError } from './errors.js';
import { runCommand } from './process.js';
import type { SynthOptions, SynthRequest, SynthResult, TtsProvider } from './provider.js';

/** Documented endpoint (https://docs.fpt.ai/docs/en/speech/api/text-to-speech/); v5 is the only version. */
export const FPTAI_ENDPOINT = 'https://api.fpt.ai/hmi/tts/v5';
export const FPTAI_KEY_ENV = 'FPT_AI_API_KEY';
/** Characters per request: 3..5000 (documented). */
export const FPTAI_MIN_CHARS = 3;
export const FPTAI_MAX_CHARS = 5000;
export const DEFAULT_FPTAI_VOICE = 'banmai';
export const DEFAULT_POLL_TIMEOUT_MS = 180_000;
/** Poll interval: starts here, grows by x1.5 per attempt up to the cap (not documented by FPT.AI). */
export const POLL_START_MS = 1500;
export const POLL_MAX_MS = 5000;
const REQUEST_TIMEOUT_MS = 60_000;

export interface FptAiVoiceInfo {
  id: string;
  gender: 'nữ' | 'nam';
  region: 'Bắc' | 'Trung' | 'Nam';
}

/** Voices of the v5 API (from the official docs). */
export const FPTAI_VOICES: readonly FptAiVoiceInfo[] = [
  { id: 'banmai', gender: 'nữ', region: 'Bắc' },
  { id: 'lannhi', gender: 'nữ', region: 'Nam' },
  { id: 'leminh', gender: 'nam', region: 'Bắc' },
  { id: 'myan', gender: 'nữ', region: 'Trung' },
  { id: 'thuminh', gender: 'nữ', region: 'Bắc' },
  { id: 'giahuy', gender: 'nam', region: 'Trung' },
  { id: 'linhsan', gender: 'nữ', region: 'Nam' },
];

/** The message shown when a spec / flag asks for FPT.AI but there is no key. */
export const FPTAI_KEY_HINT =
  `FPT.AI cần API key: lấy ở https://console.fpt.ai rồi đặt biến môi trường ${FPTAI_KEY_ENV} ` +
  `trong terminal đang chạy lệnh (PowerShell: $env:${FPTAI_KEY_ENV} = "<key>"; bash: export ${FPTAI_KEY_ENV}=<key>). ` +
  'Không ghi key vào file hay commit; hoặc dùng giọng Piper miễn phí (bỏ --voice-provider fptai)';

/** True when a non-blank key is in the options or the environment. */
export function hasFptAiKey(
  options: {
    apiKey?: string | undefined;
    env?: Record<string, string | undefined> | undefined;
  } = {},
): boolean {
  const key = options.apiKey ?? (options.env ?? process.env)[FPTAI_KEY_ENV];
  return typeof key === 'string' && key.trim().length > 0;
}

export interface FptAiProviderOptions {
  /** API key (default: env FPT_AI_API_KEY). Never logged, cached, or written anywhere. */
  apiKey?: string | undefined;
  env?: Record<string, string | undefined> | undefined;
  /** Injectable for tests (default global fetch). */
  fetch?: typeof fetch | undefined;
  /** Injectable for tests (default setTimeout). */
  sleep?: ((ms: number) => Promise<void>) | undefined;
  /** Injectable clock for the poll timeout (default Date.now). */
  now?: (() => number) | undefined;
  endpoint?: string | undefined;
  /** Give up waiting for the audio file after this long (default 180 s). */
  pollTimeoutMs?: number | undefined;
  ffmpeg?: FfmpegOptions | undefined;
}

/**
 * Splits text into parts of at most `max` characters, at sentence boundaries where possible (a
 * sentence longer than `max` is cut at whitespace). Every part has at least FPTAI_MIN_CHARS
 * characters. Joining the parts with a space gives back the text (whitespace-normalized).
 */
export function splitForFptAi(text: string, max: number = FPTAI_MAX_CHARS): string[] {
  const clean = text.replace(/\s+/gu, ' ').trim();
  if (clean.length <= max) return clean ? [clean] : [];
  const sentences: string[] = [];
  for (const m of clean.matchAll(/[^.!?…]+(?:[.!?…]+|$)\s*/gu)) {
    let s = m[0].trim();
    while (s.length > max) {
      let cut = s.lastIndexOf(' ', max);
      if (cut <= 0) cut = max;
      sentences.push(s.slice(0, cut).trim());
      s = s.slice(cut).trim();
    }
    if (s) sentences.push(s);
  }
  const parts: string[] = [];
  let current = '';
  for (const s of sentences) {
    if (current && current.length + 1 + s.length > max) {
      parts.push(current);
      current = s;
    } else {
      current = current ? `${current} ${s}` : s;
    }
  }
  if (current) parts.push(current);
  // A tiny last part (e.g. "Ừ.") is below the API minimum: borrow the tail of the previous part.
  const last = parts.at(-1);
  const prev = parts.at(-2);
  if (last !== undefined && prev !== undefined && last.length < FPTAI_MIN_CHARS) {
    if (prev.length + 1 + last.length <= max) {
      parts.splice(-2, 2, `${prev} ${last}`);
    } else {
      const cut = prev.lastIndexOf(' ', prev.length - 10);
      const at = cut > 0 ? cut : prev.length - 10;
      parts.splice(-2, 2, prev.slice(0, at).trim(), `${prev.slice(at).trim()} ${last}`);
    }
  }
  return parts;
}

export function isValidFptAiVoice(voice: string): boolean {
  return FPTAI_VOICES.some((v) => v.id === voice);
}

/** Throws VoiceoverError('fptai-invalid-input') for an unknown voice or a bad speed. */
export function assertFptAiVoiceAndSpeed(voice: string, speed: number | undefined): void {
  if (!isValidFptAiVoice(voice)) {
    throw new VoiceoverError(
      'fptai-invalid-input',
      `Giọng FPT.AI "${voice}" không hợp lệ. Giọng có sẵn: ${FPTAI_VOICES.map((v) => v.id).join(', ')}.`,
    );
  }
  if (speed !== undefined && (!Number.isInteger(speed) || speed < -3 || speed > 3)) {
    throw new VoiceoverError(
      'fptai-invalid-input',
      `Tốc độ FPT.AI phải là số nguyên từ -3 đến 3 (nhận được ${String(speed)}).`,
    );
  }
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * The FPT.AI Text-to-Speech (v5) implementation of TtsProvider.
 *
 * Flow per request: POST the raw UTF-8 text with the key / voice / speed headers -> JSON
 * `{ error, async, request_id, message }` -> poll (GET, without the key) the `async` https URL with
 * a growing delay until it returns the mp3 -> trim + loudnorm via finalizeClip. Text longer than
 * 5000 characters is split at sentence boundaries, synthesized part by part and concatenated.
 *
 * The key is held only in this closure: it is not part of cacheKey, and every error message is
 * scrubbed of it.
 */
export function createFptAiProvider(options: FptAiProviderOptions = {}): TtsProvider {
  const apiKey = (options.apiKey ?? (options.env ?? process.env)[FPTAI_KEY_ENV] ?? '').trim();
  if (!apiKey) throw new VoiceoverError('provider-unavailable', FPTAI_KEY_HINT);
  const doFetch = options.fetch ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? Date.now;
  const endpoint = options.endpoint ?? FPTAI_ENDPOINT;
  const pollTimeoutMs = options.pollTimeoutMs ?? DEFAULT_POLL_TIMEOUT_MS;

  const redact = (s: string) => s.split(apiKey).join('***');
  const fail = (code: ConstructorParameters<typeof VoiceoverError>[0], message: string) =>
    new VoiceoverError(code, redact(message));

  async function http(url: string, init: RequestInit, what: string): Promise<Response> {
    try {
      return await doFetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    } catch (error) {
      throw fail(
        'fptai-network',
        `Không kết nối được tới FPT.AI (${what}): ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** One text (3..5000 chars) -> mp3 bytes. */
  async function fetchAudio(text: string, voice: string, speed: number): Promise<Uint8Array> {
    const res = await http(
      endpoint,
      {
        method: 'POST',
        headers: {
          api_key: apiKey,
          voice,
          speed: String(speed),
          format: 'mp3',
          'Cache-Control': 'no-cache',
          'Content-Type': 'text/plain; charset=utf-8',
        },
        body: Buffer.from(text, 'utf8'),
      },
      'gửi văn bản',
    );
    const bodyText = await res.text().catch(() => '');
    if (res.status === 401 || res.status === 403) {
      throw fail(
        'fptai-auth',
        `FPT.AI từ chối API key (HTTP ${res.status}). Kiểm tra lại ${FPTAI_KEY_ENV} ở https://console.fpt.ai (key sai, hết hạn hoặc chưa bật dịch vụ TTS).`,
      );
    }
    if (res.status === 429) {
      throw fail(
        'fptai-rate-limit',
        'FPT.AI báo vượt giới hạn số yêu cầu / hạn mức (HTTP 429). Đợi một lúc rồi chạy lại (các đoạn đã tạo được lưu cache) hoặc kiểm tra gói dịch vụ.',
      );
    }
    if (!res.ok) {
      throw fail('fptai-http', `FPT.AI trả về HTTP ${res.status}: ${bodyText.slice(0, 200)}`);
    }
    let json: { error?: unknown; async?: unknown; request_id?: unknown; message?: unknown };
    try {
      json = JSON.parse(bodyText) as typeof json;
    } catch {
      throw fail('fptai-api', `FPT.AI trả về dữ liệu không phải JSON: ${bodyText.slice(0, 200)}`);
    }
    const requestId = typeof json.request_id === 'string' ? json.request_id : '(không có)';
    if (json.error !== 0) {
      throw fail(
        'fptai-api',
        `FPT.AI báo lỗi (error=${String(json.error)}): ${typeof json.message === 'string' ? json.message : '(không có thông báo)'} [request_id ${requestId}]`,
      );
    }
    const audioUrl = parseHttpsUrl(json.async);
    if (!audioUrl) {
      throw fail(
        'fptai-api',
        `FPT.AI trả về đường dẫn file âm thanh không hợp lệ (cần https): ${String(json.async).slice(0, 100)} [request_id ${requestId}]`,
      );
    }
    return pollAudio(audioUrl, requestId);
  }

  /** GET (no API key) until the file exists: 200 with audio bytes. Everything else = not ready yet. */
  async function pollAudio(url: string, requestId: string): Promise<Uint8Array> {
    const startedAt = now();
    let delay = POLL_START_MS;
    let attempts = 0;
    let lastStatus = '(chưa có phản hồi)';
    for (;;) {
      if (now() - startedAt >= pollTimeoutMs) {
        throw fail(
          'fptai-timeout',
          `Hết thời gian chờ FPT.AI tạo file âm thanh (${Math.round(pollTimeoutMs / 1000)} giây, ${attempts} lần thử, trạng thái cuối: ${lastStatus}). request_id: ${requestId}. Thử lại sau hoặc tăng thời gian chờ.`,
        );
      }
      await sleep(delay);
      attempts++;
      try {
        const res = await http(url, { method: 'GET' }, 'tải file âm thanh');
        if (res.status === 200) {
          const bytes = new Uint8Array(await res.arrayBuffer());
          // An empty body or a JSON/HTML placeholder is not audio yet.
          if (bytes.length > 0 && bytes[0] !== 0x7b && bytes[0] !== 0x3c) return bytes;
          lastStatus = '200 nhưng chưa có dữ liệu âm thanh';
        } else {
          lastStatus = `HTTP ${res.status}`;
        }
      } catch (error) {
        // Transient network trouble while polling: keep waiting until the deadline.
        lastStatus = error instanceof VoiceoverError ? error.message : 'lỗi mạng';
      }
      delay = Math.min(Math.round(delay * 1.5), POLL_MAX_MS);
    }
  }

  async function runFfmpegConcat(inputs: string[], outFile: string): Promise<void> {
    const run = options.ffmpeg?.runner ?? runCommand;
    const args = ['-hide_banner', '-nostats', '-y'];
    for (const f of inputs) args.push('-i', f);
    args.push(
      '-filter_complex',
      `${inputs.map((_, i) => `[${i}:a]`).join('')}concat=n=${inputs.length}:v=0:a=1[a]`,
      '-map',
      '[a]',
      outFile,
    );
    const res = await run(options.ffmpeg?.ffmpegPath ?? 'ffmpeg', args, {
      timeoutMs: options.ffmpeg?.timeoutMs ?? 120_000,
    });
    if (res.code !== 0) {
      throw new VoiceoverError(
        'ffmpeg-failed',
        `ffmpeg không ghép được các đoạn giọng FPT.AI (mã ${res.code}): ${res.stderr.trim().split('\n').slice(-3).join(' | ')}`,
      );
    }
  }

  return {
    id: 'fptai',
    defaultVoice: DEFAULT_FPTAI_VOICE,
    cacheKey(text: string, opts: SynthOptions): string {
      return JSON.stringify([
        'fptai',
        'v5',
        CLIP_PIPELINE_VERSION,
        opts.voice,
        opts.speed ?? 0,
        text.replace(/\s+/gu, ' ').trim(),
      ]);
    },
    async synthesize(text: string, request: SynthRequest): Promise<SynthResult> {
      const speed = request.speed ?? 0;
      assertFptAiVoiceAndSpeed(request.voice, request.speed);
      const parts = splitForFptAi(text);
      const total = parts.reduce((n, p) => n + p.length, 0);
      if (total < FPTAI_MIN_CHARS) {
        throw fail(
          'fptai-invalid-input',
          `Lời đọc quá ngắn cho FPT.AI (tối thiểu ${FPTAI_MIN_CHARS} ký tự, nhận được ${total}).`,
        );
      }
      await mkdir(dirname(request.outFile), { recursive: true });
      const rawFiles: string[] = [];
      const joined = `${request.outFile}.raw.${parts.length > 1 ? 'wav' : 'mp3'}`;
      try {
        for (const [i, part] of parts.entries()) {
          const bytes = await fetchAudio(part, request.voice, speed);
          const file =
            parts.length > 1 ? `${request.outFile}.part${i}.mp3` : `${request.outFile}.raw.mp3`;
          await writeFile(file, bytes);
          rawFiles.push(file);
        }
        const ffmpegOptions: FfmpegOptions = { ...options.ffmpeg };
        let source = rawFiles[0]!;
        if (rawFiles.length > 1) {
          await runFfmpegConcat(rawFiles, joined);
          source = joined;
        }
        await finalizeClip(source, request.outFile, ffmpegOptions);
        return {
          file: request.outFile,
          durationSec: await probeDurationSec(request.outFile, ffmpegOptions),
        };
      } finally {
        await Promise.all([...rawFiles, joined].map((f) => rm(f, { force: true })));
      }
    },
  };
}

function parseHttpsUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    return u.toString();
  } catch {
    return null;
  }
}
