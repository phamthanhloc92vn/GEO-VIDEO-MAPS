import { z } from 'zod';
import { VideoSpecSchema } from './video-spec.js';

/**
 * JSON Schema (draft 2020-12) of VideoSpec, for MCP tool input / structured output.
 * Cross-field rules (unique ids, asset references, sorted keyframes, transition
 * length) cannot be expressed in JSON Schema; run parseVideoSpec for those.
 */
export const videoSpecJsonSchema = z.toJSONSchema(VideoSpecSchema, { io: 'input' });
