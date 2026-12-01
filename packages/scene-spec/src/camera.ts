import { z } from 'zod';
import { LngLatSchema } from './primitives.js';

export const EasingSchema = z.enum(['linear', 'easeIn', 'easeOut', 'easeInOut', 'flyTo']);
export type Easing = z.infer<typeof EasingSchema>;

export const CameraKeyframeSchema = z.strictObject({
  /** Normalized position within the scene: 0 = start, 1 = end. */
  at: z.number().min(0).max(1),
  center: LngLatSchema,
  zoom: z.number().min(0).max(22),
  bearing: z.number().min(-180).max(180).default(0),
  pitch: z.number().min(0).max(85).default(0),
  /** Easing used to reach this keyframe from the previous one. */
  easing: EasingSchema.default('easeInOut'),
});
export type CameraKeyframe = z.infer<typeof CameraKeyframeSchema>;
