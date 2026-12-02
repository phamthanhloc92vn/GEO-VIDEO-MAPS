import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { exampleSpec } from '@geovideo/scene-spec';
import type { Backends, RenderBackend, TtsBackend } from '../src/backends/index.js';
import type { Env, RenderMessage } from '../src/env.js';
import { createD1Shim } from './d1-shim.js';
import { FakeR2 } from './r2-fake.js';

export const API_KEY = 'test-api-key-0123456789abcdef';
export const SIGNING_SECRET = 'test-signing-secret-0123456789ab';
export const BASE = 'https://api.test';

const MIGRATION = readFileSync(
  join(import.meta.dirname, '..', 'migrations', '0001_init.sql'),
  'utf8',
);

/** Splits the migration into statements (D1 `exec` is line based, so multi-line DDL needs prepare). */
export function migrationStatements(sql: string = MIGRATION): string[] {
  return sql
    .split('\n')
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n')
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.replace(/--.*$/gm, '').trim())
    .filter(Boolean);
}

export interface SentMessage {
  body: RenderMessage;
  delaySeconds: number | undefined;
}

export class FakeQueue {
  sent: SentMessage[] = [];
  async send(body: RenderMessage, options?: { delaySeconds?: number }): Promise<void> {
    this.sent.push({ body, delaySeconds: options?.delaySeconds });
  }
  /** Removes and returns the oldest message. */
  take(): SentMessage | undefined {
    return this.sent.shift();
  }
}

export interface TestEnv {
  env: Env;
  queue: FakeQueue;
  r2: FakeR2;
  dispose(): Promise<void>;
}

/** SQLite-backed D1 (node:sqlite) + in-memory R2 + fake queue. */
export async function createTestEnv(overrides: Partial<Env> = {}): Promise<TestEnv> {
  const db = createD1Shim();
  await db.batch(migrationStatements().map((s) => db.prepare(s)));
  const r2 = new FakeR2();
  const queue = new FakeQueue();
  const env = {
    DB: db,
    BUCKET: r2 as unknown as Env['BUCKET'],
    RENDER_QUEUE: queue as unknown as Env['RENDER_QUEUE'],
    API_KEY,
    ASSET_SIGNING_SECRET: SIGNING_SECRET,
    PUBLIC_BASE_URL: BASE,
    CORS_ALLOWED_ORIGINS: 'https://app.test',
    RENDER_BACKEND: 'local',
    LOCAL_RENDER_URL: 'http://127.0.0.1:1',
    LOCAL_RENDER_SECRET: 'local-secret-0123456789abcdef',
    TTS_URL: 'http://127.0.0.1:2',
    TTS_SECRET: 'tts-secret-0123456789abcdef',
    ...overrides,
  } as Env;
  return { env, queue, r2, dispose: async () => {} };
}

export const auth = (extra: Record<string, string> = {}) => ({
  authorization: `Bearer ${API_KEY}`,
  ...extra,
});

export const jsonInit = (
  method: string,
  body: unknown,
  headers: Record<string, string> = auth(),
) => ({
  method,
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify(body),
});

export const specWithAssetRef = (assetId: string) => {
  const spec = structuredClone(exampleSpec);
  spec.assets = spec.assets.map((a) =>
    a.id === 'photo-living' ? { ...a, url: `asset:${assetId}` } : a,
  );
  return spec;
};

/** Backends whose methods are provided by the test. */
export function fakeBackends(
  parts: { render?: RenderBackend; tts?: TtsBackend | null } = {},
): Backends {
  const render =
    parts.render ??
    ({
      id: 'local',
      start: async () => ({ handle: { kind: 'fake' } }),
      progress: async () => ({ done: false, progress: 0 }),
    } satisfies RenderBackend);
  return {
    render: () => render,
    tts: parts.tts === undefined ? null : parts.tts,
    available: () => ['local'],
  };
}
