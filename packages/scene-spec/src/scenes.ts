import { z } from 'zod';
import { CameraKeyframeSchema } from './camera.js';
import { AssetIdSchema, LngLatSchema, PolygonCoordsSchema } from './primitives.js';

export const TransitionSchema = z.strictObject({
  type: z.enum(['none', 'fade', 'slide', 'zoom']),
  durationSec: z.number().min(0).max(5),
});
export type Transition = z.infer<typeof TransitionSchema>;

/**
 * Generated voice-over clip for a scene (written by `addVoiceover`, not authored by hand):
 * `assetId` is an audio asset, played `offsetSec` after the scene starts for `durationSec` seconds.
 */
export const NarrationAudioSchema = z.strictObject({
  assetId: AssetIdSchema,
  offsetSec: z.number().min(0),
  durationSec: z.number().positive(),
});
export type NarrationAudio = z.infer<typeof NarrationAudioSchema>;

const base = {
  id: z.string().min(1),
  durationSec: z.number().min(0.5).max(120),
  transition: TransitionSchema.optional(),
  narration: z.string().optional(),
  narrationAudio: NarrationAudioSchema.optional(),
};

export const GlobeZoomInSceneSchema = z.strictObject({
  ...base,
  type: z.literal('globe_zoom_in'),
  target: LngLatSchema,
  camera: z.array(CameraKeyframeSchema).optional(),
  label: z.string().optional(),
});

export const LocationHighlightSceneSchema = z.strictObject({
  ...base,
  type: z.literal('location_highlight'),
  center: LngLatSchema,
  zoom: z.number().min(0).max(22),
  boundary: PolygonCoordsSchema.optional(),
  pinLabel: z.string().optional(),
  showRadiusKm: z.array(z.number().positive()).optional(),
});

export const PoiCategorySchema = z.enum([
  'school',
  'hospital',
  'mall',
  'airport',
  'metro',
  'highway',
  'park',
  'other',
]);

/**
 * Road geometry from the connectivity origin to the destination (GeoJSON LineString order).
 *
 * It is expected to start near `origin` and end near `location`, but this is deliberately NOT
 * validated: routing engines snap to the nearest road, so the ends are typically 10-300 m away
 * from the exact points, and a hard limit would reject perfectly good baked routes (while any
 * threshold loose enough to accept them would catch no real mistakes). The renderer draws the
 * line as given. Baked at build time by `resolveRoutes` (render-worker), never at render time.
 */
export const RouteSchema = z.array(LngLatSchema).min(2, 'A route needs at least 2 positions');
export type Route = z.infer<typeof RouteSchema>;

export const DestinationSchema = z.strictObject({
  name: z.string().min(1),
  location: LngLatSchema,
  category: PoiCategorySchema,
  travelMinutes: z.number().positive().optional(),
  mode: z.enum(['drive', 'walk', 'metro']).optional(),
  route: RouteSchema.optional(),
});
export type Destination = z.infer<typeof DestinationSchema>;

export const ConnectivitySceneSchema = z.strictObject({
  ...base,
  type: z.literal('connectivity'),
  origin: LngLatSchema,
  destinations: z.array(DestinationSchema).min(1),
});

export const AmenitiesGridSceneSchema = z.strictObject({
  ...base,
  type: z.literal('amenities_grid'),
  title: z.string().min(1),
  items: z.array(z.strictObject({ name: z.string().min(1), icon: z.string().optional() })).min(1),
});

export const PhotoKenBurnsSceneSchema = z.strictObject({
  ...base,
  type: z.literal('photo_kenburns'),
  assetIds: z.array(AssetIdSchema).min(1),
  captions: z.array(z.string()).optional(),
});

export const FloorplanRevealSceneSchema = z.strictObject({
  ...base,
  type: z.literal('floorplan_reveal'),
  assetId: AssetIdSchema,
  title: z.string().optional(),
  areaText: z.string().optional(),
});

export const PriceCtaSceneSchema = z.strictObject({
  ...base,
  type: z.literal('price_cta'),
  headline: z.string().min(1),
  priceText: z.string().optional(),
  hotline: z.string().optional(),
  qrUrl: z.url().optional(),
});

export const ProgressTimelineSceneSchema = z.strictObject({
  ...base,
  type: z.literal('progress_timeline'),
  milestones: z
    .array(
      z.strictObject({
        date: z.iso.date(),
        label: z.string().min(1),
        done: z.boolean(),
      }),
    )
    .min(1),
});

export const SceneSchema = z.discriminatedUnion('type', [
  GlobeZoomInSceneSchema,
  LocationHighlightSceneSchema,
  ConnectivitySceneSchema,
  AmenitiesGridSceneSchema,
  PhotoKenBurnsSceneSchema,
  FloorplanRevealSceneSchema,
  PriceCtaSceneSchema,
  ProgressTimelineSceneSchema,
]);
export type Scene = z.infer<typeof SceneSchema>;
export type SceneType = Scene['type'];
export type SceneOf<T extends SceneType> = Extract<Scene, { type: T }>;
