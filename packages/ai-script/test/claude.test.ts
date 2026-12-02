import Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MODEL,
  FALLBACK_BETA,
  MAX_TOKENS,
  mapApiError,
  requestDraft,
} from '../src/claude.js';
import {
  ApiRequestError,
  CredentialsError,
  DraftParseError,
  MaxTokensError,
  RefusalError,
} from '../src/errors.js';
import { SYSTEM_PROMPT } from '../src/prompt.js';
import { fakeAnthropic, sakuraDraft } from './helpers.js';

const turns = [{ role: 'user' as const, content: 'brief' }];
const H = new Headers();

describe('requestDraft: request shape (Opus 5.5 rules)', () => {
  it('uses the default model, adaptive-only thinking (omitted), effort high and a JSON schema format', async () => {
    const { client, parse } = fakeAnthropic([{}]);
    await requestDraft(client, turns);
    const params = parse.mock.calls[0]![0] as Record<string, any>;
    expect(params.model).toBe('claude-opus-5-5');
    expect(DEFAULT_MODEL).toBe('claude-opus-5-5');
    expect(params.max_tokens).toBe(MAX_TOKENS);
    expect(params.output_config.effort).toBe('high');
    expect(params.output_config.format.type).toBe('json_schema');
    expect(params.output_config.format.schema.type).toBe('object');
    // things that return 400 on this model must never be sent
    expect(params).not.toHaveProperty('thinking');
    expect(params).not.toHaveProperty('tool_choice');
    expect(params).not.toHaveProperty('temperature');
    expect(params.messages.at(-1).role).not.toBe('assistant'); // no prefill
  });

  it('caches the stable system prompt and keeps the brief in the user message', async () => {
    const { client, parse } = fakeAnthropic([{}]);
    await requestDraft(client, turns);
    const params = parse.mock.calls[0]![0] as Record<string, any>;
    expect(params.system).toEqual([
      { type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } },
    ]);
    expect(params.messages).toEqual([{ role: 'user', content: 'brief' }]);
  });

  it('enables the server-side fallback beta with the default fallbacks', async () => {
    const { client, parse } = fakeAnthropic([{}]);
    await requestDraft(client, turns);
    const params = parse.mock.calls[0]![0] as Record<string, any>;
    expect(params.betas).toEqual([FALLBACK_BETA]);
    expect(FALLBACK_BETA).toBe('server-side-fallback-2026-07-01');
    expect(params.fallbacks).toBe('default');
  });

  it('honors a custom model and max_tokens', async () => {
    const { client, parse } = fakeAnthropic([{}]);
    await requestDraft(client, turns, { model: 'claude-sonnet-5-5', maxTokens: 8000 });
    const params = parse.mock.calls[0]![0] as Record<string, any>;
    expect(params.model).toBe('claude-sonnet-5-5');
    expect(params.max_tokens).toBe(8000);
  });

  it('passes multi-turn history (repair round) in order', async () => {
    const { client, parse } = fakeAnthropic([{}]);
    await requestDraft(client, [
      { role: 'user', content: 'a' },
      { role: 'assistant', content: 'b' },
      { role: 'user', content: 'c' },
    ]);
    const params = parse.mock.calls[0]![0] as Record<string, any>;
    expect(params.messages.map((m: any) => m.role)).toEqual(['user', 'assistant', 'user']);
  });
});

describe('requestDraft: response handling', () => {
  it('returns the parsed draft and maps usage (cache fields default to 0)', async () => {
    const { client } = fakeAnthropic([
      { usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 5 } },
    ]);
    const res = await requestDraft(client, turns);
    expect(res.draft).toEqual(sakuraDraft());
    expect(res.usage).toEqual({
      inputTokens: 10,
      outputTokens: 20,
      cacheCreationInputTokens: 0,
      cacheReadInputTokens: 5,
    });
  });

  it('throws RefusalError with the stop_details category', async () => {
    const { client } = fakeAthropicRefusal();
    await expect(requestDraft(client, turns)).rejects.toMatchObject({
      name: 'RefusalError',
      category: 'general_harms',
    });
  });

  it('refusal check happens before looking at parsed_output', async () => {
    const { client } = fakeAnthropic([
      { stop_reason: 'refusal', stop_details: null, parsed_output: sakuraDraft() },
    ]);
    await expect(requestDraft(client, turns)).rejects.toBeInstanceOf(RefusalError);
  });

  it('throws MaxTokensError when the response was cut off', async () => {
    const { client } = fakeAnthropic([{ stop_reason: 'max_tokens', parsed_output: null }]);
    await expect(requestDraft(client, turns)).rejects.toBeInstanceOf(MaxTokensError);
  });

  it('throws DraftParseError when parsed_output is null', async () => {
    const { client } = fakeAnthropic([{ parsed_output: null }]);
    await expect(requestDraft(client, turns)).rejects.toBeInstanceOf(DraftParseError);
  });

  it('maps SDK errors: 401 -> credentials, 429 / 5xx -> api error', async () => {
    const auth = fakeAnthropic([new Anthropic.AuthenticationError(401, {}, 'bad key', H)]);
    await expect(requestDraft(auth.client, turns)).rejects.toBeInstanceOf(CredentialsError);
    const rate = fakeAnthropic([new Anthropic.RateLimitError(429, {}, 'slow down', H)]);
    await expect(requestDraft(rate.client, turns)).rejects.toThrow(/giới hạn tốc độ/);
    const boom = fakeAnthropic([new Anthropic.InternalServerError(500, {}, 'boom', H)]);
    await expect(requestDraft(boom.client, turns)).rejects.toBeInstanceOf(ApiRequestError);
  });
});

function fakeAthropicRefusal() {
  return fakeAnthropic([
    {
      stop_reason: 'refusal',
      stop_details: { type: 'refusal', category: 'general_harms' },
      parsed_output: null,
    },
  ]);
}

describe('mapApiError', () => {
  it('checks the most specific error first', () => {
    expect(mapApiError(new Anthropic.AuthenticationError(401, {}, 'x', H))).toBeInstanceOf(
      CredentialsError,
    );
    expect(mapApiError(new Anthropic.PermissionDeniedError(403, {}, 'no', H))).toBeInstanceOf(
      ApiRequestError,
    );
    expect(mapApiError(new Anthropic.RateLimitError(429, {}, 'x', H)).message).toMatch(/429/);
    expect(mapApiError(new Anthropic.APIError(400, {}, 'bad', H))).toBeInstanceOf(ApiRequestError);
  });

  it('turns the SDK "no credentials" plain Error into a friendly CredentialsError', () => {
    const e = mapApiError(
      new Error('Could not resolve authentication method. Expected one of apiKey, authToken'),
    );
    expect(e).toBeInstanceOf(CredentialsError);
    expect(e.message).toContain('ANTHROPIC_API_KEY');
  });

  it('wraps other errors as draft-parse errors and non-errors as API errors', () => {
    expect(mapApiError(new Error('Unexpected token'))).toBeInstanceOf(DraftParseError);
    expect(mapApiError('weird')).toBeInstanceOf(ApiRequestError);
  });

  it('never leaks the key into messages', () => {
    const e = mapApiError(new Anthropic.AuthenticationError(401, {}, 'invalid x-api-key', H));
    expect(e.message).not.toMatch(/sk-ant-[a-z0-9]/i);
  });
});
