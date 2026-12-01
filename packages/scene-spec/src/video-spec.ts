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

export const AudioSchema = z.strictObject({
  voiceoverAssetId: AssetIdSchema.optional(),
  musicAssetId: AssetIdSchema.optional(),
  musicVolume: z.number().min(0).max(1).default(0.3),
});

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
