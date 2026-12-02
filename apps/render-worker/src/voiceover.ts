import { copyFile, mkdir, stat, writeFile } from 'node:fs/promises';
import { join, parse } from 'node:path';
import {
  DEFAULT_PIPER_VOICE,
  addVoiceover,
  applyVoiceOverride,
  createFptAiProvider,
  createPiperProvider,
  getCreditCues,
  hasFptAiKey,
  toSrt,
} from '@geovideo/voiceover';
import type {
  AddVoiceoverResult,
  FptAiProviderOptions,
  PiperProviderOptions,
  ProviderRegistry,
  TtsProvider,
  VoiceOverride,
} from '@geovideo/voiceover';
import type { VideoSpec, Voice } from '@geovideo/scene-spec';
import { STUDIO_PUBLIC_DIR } from './bundle.js';

/**
 * Where generated voice-over clips live: `apps/studio/public/generated` (gitignored). They are
 * written there BEFORE bundling, so the Remotion Studio (staticFile) and any fresh bundle see them,
 * and `copyClipsIntoBundle` makes sure a bundle that was built earlier in this process (the
 * bundle cache keeps ONE bundle per process) also has the clips of the current render.
 */
export const GENERATED_DIR = join(STUDIO_PUBLIC_DIR, 'generated');
/** URL prefix (relative to `public/`) written into the spec's audio assets. */
export const GENERATED_PREFIX = 'generated/';

export interface VoiceoverRenderOptions extends PiperProviderOptions {
  /** Use this provider instead of Piper (tests, future FPT.AI). */
  provider?: TtsProvider | undefined;
  providers?: ProviderRegistry | undefined;
  /** Clip cache directory (default apps/studio/public/generated). */
  outDir?: string | undefined;
  /** Overrides the spec's audio.voice for this render (CLI --voice-provider / --voice / --voice-speed). */
  voice?: VoiceOverride | undefined;
  /** FPT.AI options (apiKey, env, fetch, ...); the key defaults to env FPT_AI_API_KEY. */
  fptai?: FptAiProviderOptions | undefined;
  /** Called once the voice is decided, BEFORE any text is synthesized (or sent to FPT.AI). */
  onVoice?: ((voice: Voice) => void) | undefined;
  /** Called after each clip: (done, total, sceneId, cached). */
  onClip?: ((done: number, total: number, sceneId: string, cached: boolean) => void) | undefined;
}

export interface PreparedVoiceover {
  spec: VideoSpec;
  result: AddVoiceoverResult;
  /** SubRip text (cues + credit cue), ready to write next to the MP4. */
  srt: string;
}

/**
 * Runs addVoiceover with Piper (paths from options, env PIPER_PATH / PIPER_MODEL / PIPER_CONFIG, or
 * tools/piper) and builds the SRT. Throws VoiceoverError('piper-missing') with the
 * "chạy npm run setup:piper" hint when Piper or the voice is not installed.
 */
export async function prepareVoiceover(
  input: VideoSpec,
  options: VoiceoverRenderOptions = {},
): Promise<PreparedVoiceover> {
  const voice = applyVoiceOverride(input.audio?.voice, options.voice);
  const spec: VideoSpec = voice
    ? { ...input, audio: { musicVolume: 0.3, ...input.audio, voice } }
    : input;
  const providerId = voice?.provider ?? 'piper';

  const providers: ProviderRegistry = { ...options.providers };
  // Providers are created lazily and only for the one the spec names: a spec that asks for FPT.AI
  // must fail with the key hint, not with "Piper is missing" (and vice versa). Without an FPT.AI
  // key nothing is registered, so addVoiceover throws the friendly error before any network call.
  if (providerId === 'fptai' && !providers.fptai && hasFptAiKey(options.fptai)) {
    providers.fptai = createFptAiProvider(options.fptai);
  }
  const provider =
    options.provider ??
    (providerId === 'piper' && !providers.piper ? createPiperProvider(options) : undefined);
  // Announce the voice only when it can really be used (no "text goes to FPT.AI" without a key).
  const usable = providers[providerId] !== undefined || provider?.id === providerId;
  if (usable) options.onVoice?.(voice ?? { provider: 'piper', voice: DEFAULT_PIPER_VOICE });
  const result = await addVoiceover(spec, {
    outDir: options.outDir ?? GENERATED_DIR,
    assetPrefix: GENERATED_PREFIX,
    provider,
    providers,
    onClip: options.onClip,
  });
  const srt = toSrt(result.cues, { extra: getCreditCues(result.spec, result.cues) });
  return { spec: result.spec, result, srt };
}

/** One line saying which TTS is used; FPT.AI gets a privacy note (text leaves the machine). */
export function describeVoice(v: Pick<Voice, 'provider' | 'voice' | 'speed'>): string {
  if (v.provider === 'fptai') {
    return (
      `Giọng đọc: FPT.AI, giọng ${v.voice}, tốc độ ${v.speed ?? 0}. ` +
      'Lưu ý: văn bản lời đọc được GỬI tới máy chủ FPT.AI (Piper thì chạy hoàn toàn trên máy).'
    );
  }
  return `Giọng đọc: Piper (chạy trên máy), giọng ${v.voice}.`;
}

/** `<dir>/<name>.mp4` -> `<dir>/<name>.srt` */
export function srtPathFor(outPath: string): string {
  const p = parse(outPath);
  return join(p.dir, `${p.name}.srt`);
}

export async function writeSrt(outPath: string, srt: string): Promise<string> {
  const path = srtPathFor(outPath);
  await mkdir(parse(path).dir, { recursive: true });
  await writeFile(path, srt, 'utf8');
  return path;
}

/**
 * Copies the clips into `<serveUrl>/public/generated/` of an already-built bundle directory
 * (Remotion serves `staticFile('generated/x.m4a')` from `<bundle>/public/generated/x.m4a`).
 * Existing files with the same size are kept (clip names are content hashes).
 */
export async function copyClipsIntoBundle(
  serveUrl: string,
  files: readonly string[],
): Promise<number> {
  if (/^https?:/i.test(serveUrl) || files.length === 0) return 0;
  const dest = join(serveUrl, 'public', GENERATED_PREFIX);
  await mkdir(dest, { recursive: true });
  let copied = 0;
  for (const file of files) {
    const target = join(dest, parse(file).base);
    const [src, existing] = await Promise.all([stat(file), stat(target).catch(() => null)]);
    if (existing && existing.size === src.size) continue;
    await copyFile(file, target);
    copied++;
  }
  return copied;
}
