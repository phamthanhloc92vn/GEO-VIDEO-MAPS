import type { ZodError } from 'zod';
import { VideoSpecSchema, type VideoSpec } from './video-spec.js';

export interface SpecError {
  /** Dotted path, e.g. "scenes.2.target.0". "(root)" for top-level issues. */
  path: string;
  message: string;
}

export type ParseResult =
  { success: true; data: VideoSpec } | { success: false; errors: SpecError[] };

export function formatZodError(error: ZodError): SpecError[] {
  return error.issues.map((issue) => ({
    path: issue.path.length ? issue.path.map(String).join('.') : '(root)',
    message: issue.message,
  }));
}

export function parseVideoSpec(input: unknown): ParseResult {
  const result = VideoSpecSchema.safeParse(input);
  return result.success
    ? { success: true, data: result.data }
    : { success: false, errors: formatZodError(result.error) };
}
