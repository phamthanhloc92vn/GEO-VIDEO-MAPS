import type { TtsProviderId } from '@geovideo/scene-spec';

/** Provider-independent synthesis options (a provider ignores the ones that are not its own). */
export interface SynthOptions {
  /** Voice name / id (Piper: model name; FPT.AI: e.g. "banmai"). */
  voice: string;
  /** Piper: length scale (1 = normal, > 1 slower). */
  lengthScale?: number | undefined;
  /** FPT.AI: speed -3..3. */
  speed?: number | undefined;
}

export interface SynthRequest extends SynthOptions {
  /** Where the FINISHED clip (normalized loudness, trimmed silence, .m4a) must be written. */
  outFile: string;
}

export interface SynthResult {
  file: string;
  /** Duration of the finished clip in seconds. */
  durationSec: number;
}

/**
 * A text-to-speech engine. `text` is always the already-normalized spoken text
 * (see normalizeForTts). A provider must deliver the clip in the pipeline's final format; use
 * `finalizeClip` (ffmpeg.ts) to loudness-normalize whatever the engine produced.
 */
export interface TtsProvider {
  readonly id: TtsProviderId;
  /** Voice used when the spec does not name one. */
  readonly defaultVoice: string;
  /** Attribution line the finished video must show (licence), if any. Piper: CC BY 4.0. */
  readonly credit?: string;
  /**
   * Stable string identifying everything that changes the audio (engine, voice, speed, text,
   * pipeline version). The voiceover cache hashes it, so equal keys must mean identical audio.
   */
  cacheKey(text: string, options: SynthOptions): string;
  synthesize(text: string, request: SynthRequest): Promise<SynthResult>;
}

/** Providers that can be used, by id. FPT.AI will register itself here in a later step. */
export type ProviderRegistry = Partial<Record<TtsProviderId, TtsProvider>>;
