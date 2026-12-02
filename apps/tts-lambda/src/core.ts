import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  TtsRequestSchema,
  type TtsClip,
  type TtsRequest,
  type TtsResponse,
} from '@geovideo/cloud-contract';
import { parseVideoSpec } from '@geovideo/scene-spec';
import type { VideoSpec } from '@geovideo/scene-spec';
import {
  VoiceoverError,
  addVoiceover,
  applyVoiceOverride,
  createFptAiProvider,
  createPiperProvider,
  getCreditCues,
  hasFptAiKey,
  toSrt,
} from '@geovideo/voiceover';
import type {
  FfmpegOptions,
  FptAiProviderOptions,
  PiperProviderOptions,
  ProviderRegistry,
} from '@geovideo/voiceover';
import type { ClipUploader } from './store.js';

export interface TtsDeps {
  /** Writable folder for clips (cache by content hash). Lambda: /tmp/... */
  workDir: string;
  piper?: PiperProviderOptions | undefined;
  fptai?: FptAiProviderOptions | undefined;
  ffmpeg?: FfmpegOptions | undefined;
  /** Needed for `store: { type: "s3" }`. */
  uploader?: ClipUploader | undefined;
}

/** Error carrying the HTTP answer: status, machine code, and whether the caller may retry. */
export class TtsError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'TtsError';
  }
}

const RETRYABLE_VOICEOVER = new Set([
  'fptai-rate-limit',
  'fptai-network',
  'fptai-timeout',
  'fptai-http',
  'timeout',
]);

/** Maps a thrown error onto the HTTP contract (the Worker's retry policy depends on `retryable`). */
export function toTtsError(error: unknown): TtsError {
  if (error instanceof TtsError) return error;
  if (error instanceof VoiceoverError) {
    if (RETRYABLE_VOICEOVER.has(error.code)) {
      return new TtsError(503, error.code, error.message, true);
    }
    if (
      error.code === 'invalid-spec' ||
      error.code === 'clip-too-long' ||
      error.code === 'fptai-invalid-input'
    ) {
      return new TtsError(422, error.code, error.message);
    }
    if (error.code === 'fptai-auth' || error.code === 'provider-unavailable') {
      return new TtsError(400, error.code, error.message);
    }
    return new TtsError(500, error.code, error.message);
  }
  return new TtsError(
    500,
    'internal_error',
    error instanceof Error ? error.message : String(error),
    true,
  );
}

const CONTENT_TYPE = 'audio/mp4';

/**
 * The voice-over job: VideoSpec -> (Piper | FPT.AI) clips per narrated scene, scenes lengthened to fit,
 * SRT with the credit line, clips handed back inline or uploaded to R2. Same code path as the local
 * `render-worker --voiceover`, i.e. identical audio.
 */
export async function runTts(raw: unknown, deps: TtsDeps): Promise<TtsResponse> {
  const req = TtsRequestSchema.safeParse(raw);
  if (!req.success) {
    throw new TtsError(
      400,
      'invalid_request',
      `Yêu cầu không hợp lệ: ${req.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
    );
  }
  const request: TtsRequest = req.data;
  const parsed = parseVideoSpec(request.spec);
  if (!parsed.success) {
    throw new TtsError(
      422,
      'invalid_spec',
      `VideoSpec không hợp lệ: ${parsed.errors
        .slice(0, 10)
        .map((e) => `${e.path}: ${e.message}`)
        .join('; ')}`,
    );
  }
  if (request.store.type === 's3' && !deps.uploader) {
    throw new TtsError(
      500,
      'misconfigured',
      'TTS function chưa cấu hình R2 (R2_ENDPOINT, R2_BUCKET_NAME, R2_*).',
    );
  }

  try {
    const input: VideoSpec = parsed.data;
    const voice = applyVoiceOverride(input.audio?.voice, request.voice);
    const spec: VideoSpec = voice
      ? { ...input, audio: { musicVolume: 0.3, ...input.audio, voice } }
      : input;
    const providerId = voice?.provider ?? 'piper';

    const providers: ProviderRegistry = {};
    if (providerId === 'fptai' && hasFptAiKey(deps.fptai)) {
      providers.fptai = createFptAiProvider({ ...deps.fptai, ffmpeg: deps.ffmpeg });
    }
    const provider =
      providerId === 'piper'
        ? createPiperProvider({ ...deps.piper, ffmpeg: deps.ffmpeg })
        : undefined;

    const outDir = join(deps.workDir, 'clips');
    const result = await addVoiceover(spec, {
      outDir,
      assetPrefix: 'generated/',
      provider,
      providers,
    });
    const srt = toSrt(result.cues, { extra: getCreditCues(result.spec, result.cues) });

    const clips: TtsClip[] = [];
    const uploaded = new Map<string, TtsClip>();
    for (const clip of result.clips) {
      const fileName = basename(clip.file);
      const shared = uploaded.get(fileName);
      if (shared) {
        clips.push({
          ...shared,
          sceneId: clip.sceneId,
          assetId: clip.assetId,
          cached: clip.cached,
        });
        continue;
      }
      const bytes = new Uint8Array(await readFile(clip.file));
      const entry: TtsClip = {
        sceneId: clip.sceneId,
        assetId: clip.assetId,
        fileName,
        contentType: CONTENT_TYPE,
        sizeBytes: bytes.byteLength,
        durationSec: clip.durationSec,
        cached: clip.cached,
      };
      if (request.store.type === 's3' && deps.uploader) {
        const key = `${request.store.keyPrefix}${fileName}`;
        await deps.uploader.put(key, bytes, CONTENT_TYPE);
        entry.key = key;
      } else {
        entry.dataBase64 = Buffer.from(bytes).toString('base64');
      }
      uploaded.set(fileName, entry);
      clips.push(entry);
    }

    const finalVoice = result.spec.audio?.voice;
    return {
      spec: result.spec,
      srt,
      clips,
      changes: result.changes,
      credits: result.credits,
      voice: {
        provider: finalVoice?.provider ?? providerId,
        voice: finalVoice?.voice ?? '',
        ...(finalVoice?.speed !== undefined ? { speed: finalVoice.speed } : {}),
      },
    };
  } catch (error) {
    throw toTtsError(error);
  }
}
