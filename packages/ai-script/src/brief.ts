import { z } from 'zod';

/**
 * What a salesperson types about a project: everything optional except the basics. The AI may only
 * use facts found here (it never invents prices, hotlines, dates or legal claims).
 */

const HexColor = z
  .string()
  .regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, 'Expected hex like #0B3D6B');

export const TravelModeSchema = z.enum(['drive', 'walk', 'metro']);
export const NearbyCategorySchema = z.enum([
  'school',
  'hospital',
  'mall',
  'airport',
  'metro',
  'highway',
  'park',
  'other',
]);

export const ProjectBriefSchema = z.strictObject({
  name: z.string().trim().min(1),
  /** Used to geocode the project unless `location` is given. */
  address: z.string().trim().min(1),
  developer: z.string().trim().min(1).optional(),
  /** Free text: concept, selling points, target buyers... */
  description: z.string().trim().min(1),
  priceText: z.string().trim().min(1).optional(),
  hotline: z.string().trim().min(1).optional(),
  /** URL turned into the QR code of the call-to-action scene. */
  qrUrl: z.url().optional(),
  /** Alias of `qrUrl` (used when `qrUrl` is missing). */
  website: z.url().optional(),
  highlights: z.array(z.string().trim().min(1)).optional(),
  amenities: z.array(z.string().trim().min(1)).optional(),
  /** Optional hints; the AI may suggest more places. */
  nearby: z
    .array(
      z.strictObject({
        name: z.string().trim().min(1),
        category: NearbyCategorySchema.optional(),
        mode: TravelModeSchema.optional(),
      }),
    )
    .optional(),
  photos: z
    .array(z.strictObject({ url: z.string().min(1), caption: z.string().trim().min(1).optional() }))
    .optional(),
  floorplans: z
    .array(
      z.strictObject({
        url: z.string().min(1),
        title: z.string().trim().min(1).optional(),
        areaText: z.string().trim().min(1).optional(),
      }),
    )
    .optional(),
  milestones: z
    .array(
      z.strictObject({
        date: z.iso.date(),
        label: z.string().trim().min(1),
        done: z.boolean(),
      }),
    )
    .optional(),
  logoUrl: z.string().min(1).optional(),
  brand: z
    .strictObject({
      primaryColor: HexColor.optional(),
      secondaryColor: HexColor.optional(),
      fontFamily: z.string().min(1).optional(),
    })
    .optional(),
  aspectRatio: z.enum(['16:9', '9:16', '1:1']).default('16:9'),
  targetDurationSec: z.number().min(20).max(120).default(45),
  /** e.g. "sang trọng", "trẻ trung", "gia đình". */
  tone: z.string().trim().min(1).optional(),
  musicUrl: z.string().min(1).optional(),
  /** [lng, lat] override: skips geocoding the address. */
  location: z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]).optional(),
});

/** Parsed brief (defaults applied). */
export type ProjectBrief = z.infer<typeof ProjectBriefSchema>;
/** Brief as typed (defaults optional). */
export type ProjectBriefInput = z.input<typeof ProjectBriefSchema>;

export interface BriefIssue {
  path: string;
  message: string;
}

export type BriefParseResult =
  { success: true; data: ProjectBrief } | { success: false; errors: BriefIssue[] };

export function parseProjectBrief(input: unknown): BriefParseResult {
  const result = ProjectBriefSchema.safeParse(input);
  if (result.success) return { success: true, data: result.data };
  return {
    success: false,
    errors: result.error.issues.map((i) => ({
      path: i.path.length ? i.path.map(String).join('.') : '(root)',
      message: i.message,
    })),
  };
}
