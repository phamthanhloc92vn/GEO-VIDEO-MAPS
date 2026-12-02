import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { SpecValidationError } from '@geovideo/render-worker';
import { AiScriptError } from '@geovideo/ai-script';
import { GeocodeError } from '@geovideo/geo-services';
import { VoiceoverError } from '@geovideo/voiceover';
import { ZodError } from 'zod';
import { JobNotFoundError } from './jobs.js';
import { PathSafetyError } from './safe-path.js';

type Block = CallToolResult['content'][number];

/**
 * Successful tool result: a short Vietnamese summary + the data as compact JSON in the text
 * (every client shows `content` to the model) and the same data as `structuredContent`.
 */
export function ok(
  summary: string,
  data: Record<string, unknown>,
  extra: Block[] = [],
): CallToolResult {
  return {
    content: [{ type: 'text', text: `${summary}\n\n${JSON.stringify(data)}` }, ...extra],
    structuredContent: data,
  };
}

/** Tool-level error (isError): the model sees the message and can fix its input and retry. */
export function fail(message: string, data?: Record<string, unknown>): CallToolResult {
  return {
    content: [{ type: 'text', text: data ? `${message}\n\n${JSON.stringify(data)}` : message }],
    ...(data ? { structuredContent: data } : {}),
    isError: true,
  };
}

/** Actionable one-string description of anything a tool can throw. */
export function describeError(error: unknown): string {
  if (error instanceof SpecValidationError) return error.message;
  if (error instanceof PathSafetyError) return `Đường dẫn không được phép: ${error.message}`;
  if (error instanceof VoiceoverError) return `Lỗi giọng đọc (${error.code}): ${error.message}`;
  if (error instanceof AiScriptError) return error.message;
  if (error instanceof JobNotFoundError) return error.message;
  if (error instanceof GeocodeError) {
    return `Nominatim lỗi: ${error.message}. Thử lại sau vài giây hoặc dùng toạ độ tự nhập.`;
  }
  if (error instanceof ZodError) {
    return `Dữ liệu không hợp lệ:\n${error.issues
      .map((i) => `  ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n')}`;
  }
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code === 'ENOENT') return `Không tìm thấy file: ${(error as Error).message}`;
  if (error instanceof Error) return error.message;
  return String(error);
}

/** Wraps a handler so nothing it throws can crash the server: it becomes a tool error. */
export function guarded<A extends unknown[]>(
  handler: (...args: A) => Promise<CallToolResult> | CallToolResult,
  log?: (message: string) => void,
): (...args: A) => Promise<CallToolResult> {
  return async (...args: A) => {
    try {
      return await handler(...args);
    } catch (error) {
      log?.(
        `tool error: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
      );
      return fail(describeError(error));
    }
  };
}
