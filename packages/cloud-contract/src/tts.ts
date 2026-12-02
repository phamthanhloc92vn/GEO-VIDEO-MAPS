import { z } from 'zod';

/** Header carrying the shared secret between the Worker and the TTS function / local services. */
export const TTS_SECRET_HEADER = 'x-api-key';

/** Where the TTS function puts the finished clips. */
export const TtsStoreSchema = z.discriminatedUnion('type', [
  /** Clips come back base64-encoded inside the response (local dev, small payloads). */
  z.strictObject({ type: z.literal('inline') }),
  /** The function uploads the clips to the R2 bucket through the S3 API (credentials are in ITS env). */
  z.strictObject({ type: z.literal('s3'), keyPrefix: z.string().min(1).max(200) }),
]);
export type TtsStore = z.infer<typeof TtsStoreSchema>;

export const TtsVoiceOverrideSchema = z.strictObject({
  provider: z.enum(['piper', 'fptai']).optional(),
  voice: z.string().min(1).max(100).optional(),
  speed: z.number().int().min(-3).max(3).optional(),
});
export type TtsVoiceOverride = z.infer<typeof TtsVoiceOverrideSchema>;

export const TtsRequestSchema = z.strictObject({
  renderId: z.string().min(1).max(100),
  /** A VideoSpec (validated by the function with parseVideoSpec). */
  spec: z.unknown(),
  voice: TtsVoiceOverrideSchema.optional(),
  store: TtsStoreSchema,
});
export type TtsRequest = z.infer<typeof TtsRequestSchema>;

export const TtsClipSchema = z.strictObject({
  sceneId: z.string(),
  /** Asset id inside the voiced spec (`vo-<sceneId>`). */
  assetId: z.string(),
  /** File name, also the last path segment of the asset url in the voiced spec. */
  fileName: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  durationSec: z.number().positive(),
  cached: z.boolean(),
  /** Present when the clip was uploaded (store.type = "s3"). */
  key: z.string().optional(),
  /** Present when store.type = "inline". */
  dataBase64: z.string().optional(),
});
export type TtsClip = z.infer<typeof TtsClipSchema>;

export const TtsResponseSchema = z.strictObject({
  /** Voiced spec: scenes lengthened, narrationAudio + credits set, clip asset urls = `generated/<fileName>`. */
  spec: z.unknown(),
  srt: z.string(),
  clips: z.array(TtsClipSchema),
  changes: z.array(
    z.strictObject({
      sceneId: z.string(),
      fromSec: z.number(),
      toSec: z.number(),
      reason: z.string(),
    }),
  ),
  credits: z.array(z.string()),
  voice: z.strictObject({
    provider: z.enum(['piper', 'fptai']),
    voice: z.string(),
    speed: z.number().optional(),
  }),
});
export type TtsResponse = z.infer<typeof TtsResponseSchema>;

/** Error body of the TTS function (`retryable` tells the Worker whether trying again can help). */
export const TtsErrorSchema = z.strictObject({
  error: z.strictObject({
    code: z.string(),
    message: z.string(),
    retryable: z.boolean().optional(),
  }),
});
export type TtsError = z.infer<typeof TtsErrorSchema>;
