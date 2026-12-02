import { z } from 'zod';
import { checkCrossFields } from './cross-validation.js';
import { AssetIdSchema, HexColorSchema, LngLatSchema, PolygonCoordsSchema } from './primitives.js';
import { SceneSchema } from './scenes.js';

export const AssetSchema = z.strictObject({
  id: AssetIdSchema,
  kind: z.enum(['image', 'video', 'audio', 'logo', 'floorplan']),
  url: z.string().min(1),
  alt: z.string().optional(),
});
export type Asset = z.infer<typeof AssetSchema>;

export const MetaSchema = z.strictObject({
  title: z.string().min(1),
  aspectRatio: z.enum(['16:9', '9:16', '1:1']),
  fps: z.union([z.literal(24), z.literal(25), z.literal(30), z.literal(60)]).default(30),
  resolution: z.enum(['720p', '1080p', '4k']).default('1080p'),
  language: z.string().min(2).default('vi'),
});
export type Meta = z.infer<typeof MetaSchema>;

export const ProjectSchema = z.strictObject({
  name: z.string().min(1),
  developer: z.string().optional(),
  location: LngLatSchema,
  boundary: PolygonCoordsSchema.optional(),
  address: z.string().optional(),
  priceText: z.string().optional(),
  hotline: z.string().optional(),
});

export const BrandSchema = z.strictObject({
  primaryColor: HexColorSchema,
  secondaryColor: HexColorSchema,
  fontFamily: z.string().optional(),
  logoAssetId: AssetIdSchema.optional(),
});

/** Text-to-speech providers a spec can name. Which ones are actually available is up to the host. */
export const TtsProviderIdSchema = z.enum(['piper', 'fptai']);
export type TtsProviderId = z.infer<typeof TtsProviderIdSchema>;

export const VoiceSchema = z.strictObject({
  provider: TtsProviderIdSchema,
  /** Piper: voice name (e.g. "vi_VN-vais1000-medium"); FPT.AI: voice id (e.g. "banmai"). */
  voice: z.string().min(1),
  /** Piper only: speaking length scale (1 = normal, >1 slower, <1 faster). */
  lengthScale: z.number().min(0.5).max(2).optional(),
  /** FPT.AI only: speaking speed -3 (slowest) .. 3 (fastest). */
  speed: z.number().int().min(-3).max(3).optional(),
});
export type Voice = z.infer<typeof VoiceSchema>;

export const AudioSchema = z.strictObject({
  voiceoverAssetId: AssetIdSchema.optional(),
  musicAssetId: AssetIdSchema.optional(),
  musicVolume: z.number().min(0).max(1).default(0.3),
  /** Voice used to generate scene narration (see @geovideo/voiceover). */
  voice: VoiceSchema.optional(),
  /** Burn subtitles for narrated scenes; default true when narration audio exists. */
  subtitles: z.boolean().optional(),
  /** Spoken respellings for names/words the TTS mispronounces (whole word, case-insensitive). */
  pronunciations: z.record(z.string().min(1), z.string()).optional(),
  /** Attribution lines shown on the closing scene (e.g. the voice licence); set by addVoiceover. */
  credits: z.array(z.string().min(1)).optional(),
});
export type AudioConfig = z.infer<typeof AudioSchema>;

export const VideoSpecSchema = z
  .strictObject({
    version: z.literal('1'),
    meta: MetaSchema,
    project: ProjectSchema,
    brand: BrandSchema,
    assets: z.array(AssetSchema).default([]),
    audio: AudioSchema.optional(),
    scenes: z.array(SceneSchema).min(1),
  })
  .superRefine(checkCrossFields);

/** Parsed spec (defaults applied). */
export type VideoSpec = z.infer<typeof VideoSpecSchema>;
/** Spec as authored (defaults optional). */
export type VideoSpecInput = z.input<typeof VideoSpecSchema>;
