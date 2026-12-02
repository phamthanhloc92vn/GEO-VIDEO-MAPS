import { z } from 'zod';

/** Header carrying the shared secret of the local render service (`render-worker serve`). */
export const LOCAL_RENDER_SECRET_HEADER = 'x-geovideo-secret';

export const LocalRenderRequestSchema = z.strictObject({
  /** Chosen by the caller (the API render id); the service is idempotent per id. */
  id: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/),
  /** The final VideoSpec: voice-over done, asset urls absolute (http/https) or studio-public relative. */
  spec: z.unknown(),
  compositionId: z.string().optional(),
  crf: z.number().int().min(0).max(51).optional(),
});
export type LocalRenderRequest = z.infer<typeof LocalRenderRequestSchema>;

export const LocalRenderStateSchema = z.enum(['queued', 'running', 'done', 'failed', 'cancelled']);
export type LocalRenderState = z.infer<typeof LocalRenderStateSchema>;

export const LocalRenderStatusSchema = z.strictObject({
  id: z.string(),
  state: LocalRenderStateSchema,
  /** 0..1 */
  progress: z.number().min(0).max(1),
  stage: z.string(),
  message: z.string().nullable(),
  error: z.string().nullable(),
  /** Present when done. */
  output: z
    .strictObject({
      fileName: z.string(),
      sizeBytes: z.number().int().nonnegative(),
      durationSec: z.number(),
      width: z.number().int(),
      height: z.number().int(),
      fps: z.number(),
      hasAudio: z.boolean(),
    })
    .nullable(),
});
export type LocalRenderStatus = z.infer<typeof LocalRenderStatusSchema>;
