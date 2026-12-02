import { describe, expect, it } from 'vitest';
import {
  LocalRenderRequestSchema,
  LocalRenderStatusSchema,
  TtsRequestSchema,
  TtsResponseSchema,
} from '../src/index.js';

describe('TtsRequestSchema', () => {
  it('accepts inline and s3 stores', () => {
    expect(
      TtsRequestSchema.safeParse({ renderId: 'r1', spec: {}, store: { type: 'inline' } }).success,
    ).toBe(true);
    expect(
      TtsRequestSchema.safeParse({
        renderId: 'r1',
        spec: {},
        voice: { provider: 'fptai', voice: 'banmai', speed: -1 },
        store: { type: 's3', keyPrefix: 'renders/r1/voice/' },
      }).success,
    ).toBe(true);
  });
  it('rejects unknown keys and bad speed', () => {
    expect(
      TtsRequestSchema.safeParse({ renderId: 'r', spec: {}, store: { type: 'inline' }, x: 1 })
        .success,
    ).toBe(false);
    expect(
      TtsRequestSchema.safeParse({
        renderId: 'r',
        spec: {},
        voice: { speed: 9 },
        store: { type: 'inline' },
      }).success,
    ).toBe(false);
  });
});

describe('responses', () => {
  it('parses a response', () => {
    const r = TtsResponseSchema.safeParse({
      spec: {},
      srt: '',
      clips: [
        {
          sceneId: 's',
          assetId: 'vo-s',
          fileName: 'vo-1.m4a',
          contentType: 'audio/mp4',
          sizeBytes: 3,
          durationSec: 1.2,
          cached: false,
          dataBase64: 'AAAA',
        },
      ],
      changes: [],
      credits: [],
      voice: { provider: 'piper', voice: 'v' },
    });
    expect(r.success).toBe(true);
  });
  it('local render ids are path-safe', () => {
    expect(LocalRenderRequestSchema.safeParse({ id: '../x', spec: {} }).success).toBe(false);
    expect(LocalRenderRequestSchema.safeParse({ id: 'r_abc-1', spec: {} }).success).toBe(true);
    expect(
      LocalRenderStatusSchema.safeParse({
        id: 'a',
        state: 'running',
        progress: 0.5,
        stage: 'rendering',
        message: null,
        error: null,
        output: null,
      }).success,
    ).toBe(true);
  });
});
