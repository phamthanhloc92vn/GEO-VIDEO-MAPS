import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import {
  ApiRequestError,
  CredentialsError,
  DraftParseError,
  MaxTokensError,
  RefusalError,
} from './errors.js';
import { ScriptDraftSchema } from './draft.js';
import type { ScriptDraft } from './draft.js';
import { SYSTEM_PROMPT } from './prompt.js';

export const DEFAULT_MODEL = 'claude-opus-5-5';
export const MAX_TOKENS = 16_000;
/** Beta that lets the server retry on a substitute model when the requested one declines. */
export const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheCreationInputTokens: number;
  cacheReadInputTokens: number;
}

export const emptyUsage = (): TokenUsage => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheCreationInputTokens: 0,
  cacheReadInputTokens: 0,
});

export function addUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheCreationInputTokens: a.cacheCreationInputTokens + b.cacheCreationInputTokens,
    cacheReadInputTokens: a.cacheReadInputTokens + b.cacheReadInputTokens,
  };
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface RequestDraftOptions {
  model?: string;
  maxTokens?: number;
}

export interface DraftResponse {
  draft: ScriptDraft;
  usage: TokenUsage;
  model: string;
}

/**
 * One structured-output call: `client.beta.messages.parse` with a zod output format, adaptive
 * thinking left at its default (always on for Opus 5.5: the `thinking` parameter is omitted),
 * `effort: "high"`, server-side refusal fallbacks, and the stable system prompt cached.
 * Refusals, truncation, auth and API failures are turned into typed errors.
 */
export async function requestDraft(
  client: Anthropic,
  messages: readonly ChatTurn[],
  options: RequestDraftOptions = {},
): Promise<DraftResponse> {
  const model = options.model ?? DEFAULT_MODEL;
  const maxTokens = options.maxTokens ?? MAX_TOKENS;
  let response;
  try {
    response = await client.beta.messages.parse({
      model,
      max_tokens: maxTokens,
      system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      output_config: { format: zodOutputFormat(ScriptDraftSchema), effort: 'high' },
      betas: [FALLBACK_BETA],
      fallbacks: 'default',
    });
  } catch (error) {
    throw mapApiError(error);
  }

  // Always look at stop_reason before reading content.
  if (response.stop_reason === 'refusal') {
    throw new RefusalError(response.stop_details?.category);
  }
  if (response.stop_reason === 'max_tokens') throw new MaxTokensError(maxTokens);
  const parsed = response.parsed_output;
  if (!parsed) {
    throw new DraftParseError(
      `Claude không trả về bản nháp hợp lệ (stop_reason: ${String(response.stop_reason)}).`,
    );
  }
  const usage = response.usage;
  return {
    draft: parsed,
    model: response.model,
    usage: {
      inputTokens: usage.input_tokens,
      outputTokens: usage.output_tokens,
      cacheCreationInputTokens: usage.cache_creation_input_tokens ?? 0,
      cacheReadInputTokens: usage.cache_read_input_tokens ?? 0,
    },
  };
}

export const CREDENTIALS_HELP =
  'Chưa có thông tin đăng nhập Anthropic. Đặt biến môi trường ANTHROPIC_API_KEY ' +
  '(không ghi vào file hay commit), ví dụ PowerShell: $env:ANTHROPIC_API_KEY = "sk-ant-..."';

/** Most specific SDK error first. */
export function mapApiError(error: unknown): Error {
  if (error instanceof Anthropic.AuthenticationError) {
    return new CredentialsError(
      `Anthropic từ chối khoá API (401). ${CREDENTIALS_HELP} Kiểm tra khoá còn hiệu lực.`,
    );
  }
  if (error instanceof Anthropic.PermissionDeniedError) {
    return new ApiRequestError(`Khoá API không có quyền dùng mô hình này (403): ${error.message}`);
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new ApiRequestError(
      'Anthropic báo vượt giới hạn tốc độ (429) sau khi đã tự thử lại. Đợi một lúc rồi chạy lại.',
    );
  }
  if (error instanceof Anthropic.APIError) {
    return new ApiRequestError(`Lỗi API Anthropic: ${error.message}`);
  }
  // The SDK throws a plain Error at request time when no credential could be found at all.
  if (error instanceof Error && /authentication method|apiKey|authToken/i.test(error.message)) {
    return new CredentialsError(CREDENTIALS_HELP);
  }
  if (error instanceof Error) {
    return new DraftParseError(`Không đọc được phản hồi của Claude: ${error.message}`);
  }
  return new ApiRequestError(String(error));
}
