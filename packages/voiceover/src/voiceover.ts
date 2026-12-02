import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { getSceneTimeline, parseVideoSpec } from '@geovideo/scene-spec';
import type { Scene, TtsProviderId, VideoSpec, Voice } from '@geovideo/scene-spec';
import { VoiceoverError } from './errors.js';
import { DEFAULT_FPTAI_VOICE, FPTAI_KEY_HINT, assertFptAiVoiceAndSpeed } from './fptai.js';
import { DEFAULT_PIPER_VOICE } from './piper.js';
import { normalizeForTts } from './normalize.js';
import type { ProviderRegistry, SynthOptions, TtsProvider } from './provider.js';
import { getSubtitleCues } from './subtitles.js';
import type { SubtitleCue } from './subtitles.js';

/** Silence before the voice starts, after the scene starts. */
export const DEFAULT_LEAD_IN_SEC = 0.3;
/** Silence after the voice ends, before the scene's outgoing transition starts. */
export const DEFAULT_TAIL_SEC = 0.4;
/** Extended scene durations are rounded UP to a multiple of this. */
export const DURATION_STEP_SEC = 0.1;
/** Scene durations are limited to 120 s by the schema. */
const MAX_SCENE_SEC = 120;
/** Asset ids / file names written by this module start with this (see stripGeneratedAssets). */
export const VOICEOVER_ASSET_PREFIX = 'vo-';

export interface AddVoiceoverOptions {
  /** Absolute directory the clips (and their metadata) are written to and cached in. */
  outDir: string;
  /**
   * Prefix of the asset URLs written into the spec, relative to the host's public folder
   * (e.g. "generated/" when `outDir` is `<public>/generated`).
   */
  assetPrefix: string;
  /** One provider, used when it matches the spec's voice (or when the spec names none). */
  provider?: TtsProvider | undefined;
  /** Providers by id; the spec's `audio.voice.provider` selects one. */
  providers?: ProviderRegistry | undefined;
  leadInSec?: number | undefined;
  tailSec?: number | undefined;
  /** Called after each clip: (done, total, sceneId, cached). */
  onClip?: ((done: number, total: number, sceneId: string, cached: boolean) => void) | undefined;
}

export interface SceneChange {
  sceneId: string;
  fromSec: number;
  toSec: number;
  reason: string;
}

export interface VoiceoverClip {
  sceneId: string;
  assetId: string;
  /** Absolute path of the m4a clip. */
  file: string;
  /** URL written into the spec asset (assetPrefix + file name). */
  url: string;
  durationSec: number;
  cached: boolean;
  /** The normalized text that was spoken. */
  spokenText: string;
}

export interface AddVoiceoverResult {
  /** New spec (the input is never mutated): audio assets, narrationAudio, extended scenes. */
  spec: VideoSpec;
  /** Scenes whose duration had to grow so that their narration fits. */
  changes: SceneChange[];
  clips: VoiceoverClip[];
  /** Subtitle cues in absolute video time (also computable later with getSubtitleCues). */
  cues: SubtitleCue[];
  /** Attribution lines required by the provider (also stored in `spec.audio.credits`). */
  credits: string[];
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;
const ceilStep = (n: number) => round3(Math.ceil(n / DURATION_STEP_SEC - 1e-9) * DURATION_STEP_SEC);

/** Piper reads the end of a sentence better with a final stop; harmless for other providers. */
export function ensureFinalPunctuation(text: string): string {
  return /[.!?…]$/u.test(text) ? text : `${text}.`;
}

/** Chooses the provider for the spec's voice; throws a clear error when there is none. */
export function resolveProvider(
  voice: Voice | undefined,
  options: Pick<AddVoiceoverOptions, 'provider' | 'providers'>,
): { provider: TtsProvider; voice: Voice } {
  const registry: ProviderRegistry = { ...options.providers };
  if (options.provider) registry[options.provider.id] ??= options.provider;
  if (!voice) {
    const provider = options.provider ?? registry.piper ?? Object.values(registry)[0];
    if (!provider) {
      throw new VoiceoverError(
        'provider-unavailable',
        'Chưa có nhà cung cấp giọng đọc nào (cần Piper: chạy npm run setup:piper).',
      );
    }
    return { provider, voice: { provider: provider.id, voice: provider.defaultVoice } };
  }
  const provider = registry[voice.provider];
  if (!provider) {
    const hint =
      voice.provider === 'fptai'
        ? FPTAI_KEY_HINT
        : `nhà cung cấp "${voice.provider}" chưa được đăng ký`;
    throw new VoiceoverError(
      'provider-unavailable',
      `Không thể tạo giọng đọc với provider "${voice.provider}": ${hint}.`,
    );
  }
  return { provider, voice };
}

/** Per-render overrides of the spec's `audio.voice` (CLI --voice-provider / --voice / --voice-speed). */
export interface VoiceOverride {
  provider?: TtsProviderId | undefined;
  voice?: string | undefined;
  speed?: number | undefined;
}

/**
 * Parses the raw CLI strings of --voice-provider / --voice / --voice-speed (shared by the
 * render-worker and ai-script CLIs). Throws Error with a readable message.
 */
export function parseVoiceFlags(raw: {
  provider?: string | undefined;
  voice?: string | undefined;
  speed?: string | undefined;
}): VoiceOverride {
  const out: VoiceOverride = {};
  if (raw.provider !== undefined) {
    if (raw.provider !== 'piper' && raw.provider !== 'fptai') {
      throw new Error(`--voice-provider must be "piper" or "fptai" (got "${raw.provider}")`);
    }
    out.provider = raw.provider;
  }
  if (raw.voice !== undefined) {
    if (raw.voice.trim() === '') throw new Error('--voice must not be empty');
    out.voice = raw.voice.trim();
  }
  if (raw.speed !== undefined) {
    const n = Number(raw.speed);
    if (raw.speed.trim() === '' || !Number.isInteger(n) || n < -3 || n > 3) {
      throw new Error(`--voice-speed must be an integer between -3 and 3 (got "${raw.speed}")`);
    }
    out.speed = n;
  }
  return out;
}

/**
 * Applies an override to the spec's voice. Switching provider drops the spec's voice id and
 * settings (a Piper model name is not an FPT.AI voice) unless `voice` is given; the provider's
 * default voice is used otherwise. Returns `undefined` when nothing is overridden and the spec has
 * no voice. `speed` only exists for FPT.AI.
 */
export function applyVoiceOverride(
  voice: Voice | undefined,
  override: VoiceOverride | undefined,
): Voice | undefined {
  if (
    !override ||
    (!override.provider && override.voice === undefined && override.speed === undefined)
  ) {
    return voice;
  }
  const provider = override.provider ?? voice?.provider ?? 'piper';
  const same = voice?.provider === provider;
  if (override.speed !== undefined && provider !== 'fptai') {
    throw new VoiceoverError(
      'invalid-spec',
      '--voice-speed chỉ dùng cho FPT.AI (--voice-provider fptai); Piper dùng lengthScale trong spec.',
    );
  }
  const result: Voice = {
    provider,
    voice:
      override.voice ??
      (same && voice
        ? voice.voice
        : provider === 'fptai'
          ? DEFAULT_FPTAI_VOICE
          : DEFAULT_PIPER_VOICE),
  };
  if (same && voice?.lengthScale !== undefined) result.lengthScale = voice.lengthScale;
  const speed = override.speed ?? (same ? voice?.speed : undefined);
  if (speed !== undefined) result.speed = speed;
  if (provider === 'fptai') assertFptAiVoiceAndSpeed(result.voice, result.speed);
  return result;
}

/** Drops assets and narrationAudio produced by an earlier addVoiceover run (idempotency). */
function stripGeneratedAssets(spec: VideoSpec): VideoSpec {
  const generated = new Set(
    spec.scenes.flatMap((s) => (s.narrationAudio ? [s.narrationAudio.assetId] : [])),
  );
  return {
    ...spec,
    assets: spec.assets.filter(
      (a) => !(generated.has(a.id) && a.id.startsWith(VOICEOVER_ASSET_PREFIX)),
    ),
    scenes: spec.scenes.map((s) => {
      if (!s.narrationAudio) return s;
      const rest: { narrationAudio?: unknown } = { ...s };
      delete rest.narrationAudio;
      return rest as Scene;
    }),
  };
}

interface ClipMeta {
  durationSec: number;
  spokenText: string;
}

async function readMeta(path: string): Promise<ClipMeta | null> {
  try {
    const meta = JSON.parse(await readFile(path, 'utf8')) as Partial<ClipMeta>;
    if (typeof meta.durationSec === 'number' && meta.durationSec > 0) {
      return { durationSec: meta.durationSec, spokenText: meta.spokenText ?? '' };
    }
  } catch {
    // missing or corrupt: resynthesize
  }
  return null;
}

/**
 * Generates a voice-over for every scene that has `narration` and fits the scenes to it.
 *
 * Per narrated scene: normalize the text (spec.audio.pronunciations as lexicon) -> synthesize
 * (cached by hash of provider.cacheKey in `outDir`, so re-renders are instant) -> measure the
 * clip. The clip starts `leadInSec` after the scene starts and must end `tailSec` before the
 * scene's end minus the overlap of the NEXT scene's incoming transition (that overlap is the
 * outgoing transition of this scene, during which it fades away):
 *
 *   available = durationSec - leadIn - tail - overlap(next.transition)
 *
 * If the clip is longer, the scene's `durationSec` grows to `leadIn + clip + tail + overlap`
 * (rounded up to 0.1 s) and the change is reported. Scenes are never shortened.
 */
export async function addVoiceover(
  input: VideoSpec,
  options: AddVoiceoverOptions,
): Promise<AddVoiceoverResult> {
  const leadIn = options.leadInSec ?? DEFAULT_LEAD_IN_SEC;
  const tail = options.tailSec ?? DEFAULT_TAIL_SEC;
  const outDir = resolve(options.outDir);
  const spec = stripGeneratedAssets(input);
  const { provider, voice } = resolveProvider(spec.audio?.voice, options);
  const synthOptions: SynthOptions = {
    voice: voice.voice,
    lengthScale: voice.lengthScale,
    speed: voice.speed,
  };
  const lexicon = spec.audio?.pronunciations;
  const prefix = options.assetPrefix.replace(/\\/g, '/').replace(/^\/+/, '');
  const urlPrefix = prefix === '' || prefix.endsWith('/') ? prefix : `${prefix}/`;

  const narrated = spec.scenes.filter((s) => (s.narration ?? '').trim().length > 0);
  await mkdir(outDir, { recursive: true });

  const changes: SceneChange[] = [];
  const clips: VoiceoverClip[] = [];
  const newAssets: VideoSpec['assets'] = [];
  const scenes: Scene[] = [];
  let done = 0;

  for (let i = 0; i < spec.scenes.length; i++) {
    const scene = spec.scenes[i]!;
    const text = (scene.narration ?? '').trim();
    if (!text) {
      scenes.push(scene);
      continue;
    }
    const spokenText = ensureFinalPunctuation(normalizeForTts(text, { lexicon }));
    if (!/[\p{L}\p{N}]/u.test(spokenText)) {
      scenes.push(scene);
      continue;
    }
    const key = provider.cacheKey(spokenText, synthOptions);
    const hash = createHash('sha256').update(key).digest('hex').slice(0, 16);
    const base = `${VOICEOVER_ASSET_PREFIX}${hash}`;
    const file = join(outDir, `${base}.m4a`);
    const metaFile = join(outDir, `${base}.json`);

    let meta = existsSync(file) ? await readMeta(metaFile) : null;
    const cached = meta !== null;
    if (!meta) {
      const tmp = join(outDir, `${base}.tmp.m4a`);
      const result = await provider.synthesize(spokenText, { ...synthOptions, outFile: tmp });
      await rename(tmp, file);
      meta = { durationSec: result.durationSec, spokenText };
      await writeFile(metaFile, JSON.stringify({ ...meta, key }, null, 2));
      await rm(`${tmp}.raw.wav`, { force: true });
    }
    options.onClip?.(++done, narrated.length, scene.id, cached);

    const next = spec.scenes[i + 1];
    const nextOverlap =
      next?.transition && next.transition.type !== 'none' ? next.transition.durationSec : 0;
    const clipSec = round3(meta.durationSec);
    const needed = leadIn + clipSec + tail + nextOverlap;
    let durationSec = scene.durationSec;
    if (needed > durationSec + 1e-9) {
      durationSec = ceilStep(needed);
      if (durationSec > MAX_SCENE_SEC) {
        throw new VoiceoverError(
          'clip-too-long',
          `Lời đọc của scene "${scene.id}" dài ${clipSec.toFixed(1)} giây, vượt giới hạn ${MAX_SCENE_SEC} giây của một scene; hãy rút gọn.`,
        );
      }
      changes.push({
        sceneId: scene.id,
        fromSec: scene.durationSec,
        toSec: durationSec,
        reason:
          `lời đọc ${clipSec.toFixed(2)} s + mở đầu ${leadIn} s + kết ${tail} s` +
          (nextOverlap > 0 ? ` + chuyển cảnh ${nextOverlap} s` : ''),
      });
    }

    const assetId = `${VOICEOVER_ASSET_PREFIX}${scene.id}`;
    newAssets.push({ id: assetId, kind: 'audio', url: `${urlPrefix}${base}.m4a` });
    clips.push({
      sceneId: scene.id,
      assetId,
      file,
      url: `${urlPrefix}${base}.m4a`,
      durationSec: clipSec,
      cached,
      spokenText,
    });
    scenes.push({
      ...scene,
      durationSec,
      narrationAudio: { assetId, offsetSec: leadIn, durationSec: clipSec },
    });
  }

  const credits = [...(spec.audio?.credits ?? [])];
  if (provider.credit && clips.length > 0 && !credits.includes(provider.credit)) {
    credits.push(provider.credit);
  }
  const candidate: VideoSpec = {
    ...spec,
    assets: [...spec.assets.filter((a) => !newAssets.some((n) => n.id === a.id)), ...newAssets],
    audio: {
      musicVolume: 0.3,
      ...spec.audio,
      voice,
      ...(credits.length > 0 ? { credits } : {}),
    },
    scenes,
  };
  const parsed = parseVideoSpec(candidate);
  if (!parsed.success) {
    throw new VoiceoverError(
      'invalid-spec',
      `Spec sau khi thêm giọng đọc không hợp lệ: ${parsed.errors.map((e) => `${e.path}: ${e.message}`).join('; ')}`,
    );
  }
  return {
    spec: parsed.data,
    changes,
    clips,
    cues: getSubtitleCues(parsed.data),
    credits,
  };
}

/**
 * Credit cue for the SRT: the licence lines over the closing scene (the last `price_cta`, else the
 * last scene), starting after that scene's narration cue so the two never stack.
 */
export function getCreditCues(
  spec: VideoSpec,
  cues: readonly SubtitleCue[] = getSubtitleCues(spec),
): { startSec: number; endSec: number; text: string }[] {
  const credits = spec.audio?.credits ?? [];
  if (credits.length === 0) return [];
  const timeline = getSceneTimeline(spec);
  let index = timeline.length - 1;
  for (let i = spec.scenes.length - 1; i >= 0; i--) {
    if (spec.scenes[i]?.type === 'price_cta') {
      index = i;
      break;
    }
  }
  const t = timeline[index];
  if (!t) return [];
  const lastCueEnd = Math.max(
    t.startSec,
    ...cues.filter((c) => c.sceneId === t.sceneId).map((c) => c.endSec),
  );
  const startSec = t.endSec - lastCueEnd >= 1 ? lastCueEnd : t.startSec;
  return [{ startSec, endSec: t.endSec, text: credits.join('\n') }];
}
