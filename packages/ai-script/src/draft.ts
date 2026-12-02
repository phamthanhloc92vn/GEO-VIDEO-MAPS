import { z } from 'zod';

/**
 * The SIMPLE script draft Claude fills in. It is deliberately flat and every field is
 * required-but-nullable, so it stays inside what structured outputs support (no unions of
 * objects, no optional keys, no tuples, no min/max). `build.ts` turns it into a real VideoSpec,
 * using only the brief and real geodata for anything factual.
 */

export const SCENE_KINDS = [
  'globe_zoom_in',
  'location_highlight',
  'connectivity',
  'amenities_grid',
  'photo_kenburns',
  'floorplan_reveal',
  'progress_timeline',
  'price_cta',
] as const;
export type SceneKind = (typeof SCENE_KINDS)[number];

export const TRANSITION_TYPES = ['none', 'fade', 'slide', 'zoom'] as const;

/** Icon names the amenities scene can draw (packages/templates/src/icons/paths.ts). */
export const ICON_NAMES = [
  'pool',
  'dumbbell',
  'tree',
  'school',
  'shop',
  'shield',
  'parking',
  'playground',
  'bbq',
  'spa',
  'garden',
  'wifi',
  'elevator',
  'cafe',
  'hospital',
  'star',
] as const;

export const DESTINATION_CATEGORIES = [
  'school',
  'hospital',
  'mall',
  'airport',
  'metro',
  'highway',
  'park',
  'other',
] as const;
export const TRAVEL_MODES = ['drive', 'walk', 'metro'] as const;

export const DraftDestinationSchema = z.object({
  /** Short Vietnamese name shown on screen, e.g. "Ga Metro Bình Thái". */
  name: z.string(),
  /** Text a geocoder can find, e.g. "Ga Bình Thái, Thủ Đức, Thành phố Hồ Chí Minh". */
  searchQuery: z.string(),
  category: z.enum(DESTINATION_CATEGORIES),
  mode: z.enum(TRAVEL_MODES),
});
export type DraftDestination = z.infer<typeof DraftDestinationSchema>;

export const DraftSceneSchema = z.object({
  kind: z.enum(SCENE_KINDS),
  durationSec: z.number(),
  transition: z.enum(TRANSITION_TYPES),
  /** Vietnamese voice-over line for this scene (empty string for none). */
  narration: z.string(),
  /** price_cta: the call-to-action headline. */
  headline: z.string().nullable(),
  /** amenities_grid / floorplan_reveal: scene title. */
  title: z.string().nullable(),
  /** globe_zoom_in: place label; location_highlight: pin label. */
  label: z.string().nullable(),
  /** amenities_grid: amenity names (from the brief). */
  items: z.array(z.string()).nullable(),
  /** amenities_grid: one icon name per item, same order; must come from the allowed icon list. */
  iconHints: z.array(z.string()).nullable(),
  /** photo_kenburns: indexes into the brief photos, in display order. */
  photoIndexes: z.array(z.number()).nullable(),
  /** photo_kenburns: one short caption per photo, same order. */
  captions: z.array(z.string()).nullable(),
  /** floorplan_reveal: index into the brief floorplans. */
  floorplanIndex: z.number().nullable(),
  /** location_highlight: radius rings in km, e.g. [1, 3, 5]. */
  radiusKm: z.array(z.number()).nullable(),
  /** connectivity: 3-5 well-known real places near the address. */
  destinations: z.array(DraftDestinationSchema).nullable(),
});
export type DraftScene = z.infer<typeof DraftSceneSchema>;

export const ScriptDraftSchema = z.object({
  /** Video title (Vietnamese). */
  title: z.string(),
  scenes: z.array(DraftSceneSchema),
});
export type ScriptDraft = z.infer<typeof ScriptDraftSchema>;
