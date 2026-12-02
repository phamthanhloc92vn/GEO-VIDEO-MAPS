import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type Anthropic from '@anthropic-ai/sdk';
import { vi } from 'vitest';
import type { FetchLike } from '@geovideo/geo-services';
import type { LngLat } from '@geovideo/scene-spec';
import { ProjectBriefSchema } from '../src/brief.js';
import type { ProjectBrief } from '../src/brief.js';
import { ScriptDraftSchema } from '../src/draft.js';
import type { DraftScene, SceneKind, ScriptDraft } from '../src/draft.js';

const example = (name: string): unknown =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../examples/${name}`, import.meta.url)), 'utf8'));

/**
 * The sample brief WITHOUT its pinned `location` (the example pins it because the fictional address
 * does not geocode precisely), so the tests exercise project geocoding by default.
 */
export function sakuraBrief(over: Partial<ProjectBrief> = {}): ProjectBrief {
  const { location: _pinned, ...brief } = ProjectBriefSchema.parse(example('brief-sakura.json'));
  void _pinned;
  return { ...brief, ...over };
}

export function sakuraDraft(): ScriptDraft {
  return ScriptDraftSchema.parse(example('draft-sakura.json'));
}

/** A draft scene with every field present (null), overridable. */
export function scene(kind: SceneKind, over: Partial<DraftScene> = {}): DraftScene {
  return {
    kind,
    durationSec: 6,
    transition: 'fade',
    narration: '',
    headline: null,
    title: null,
    label: null,
    items: null,
    iconHints: null,
    photoIndexes: null,
    captions: null,
    floorplanIndex: null,
    radiusKm: null,
    destinations: null,
    ...over,
  };
}

export const PROJECT_LNGLAT: LngLat = [106.7655, 10.8467];

/** What the fake Nominatim knows: query substring (lowercase) -> [lon, lat, class, type]. */
export type World = Record<string, [number, number, string, string]>;

export const WORLD: World = {
  'linh trung': [106.7655, 10.8467, 'highway', 'primary'],
  'bình thái': [106.7639, 10.8326, 'railway', 'station'],
  vincom: [106.7406, 10.802, 'shop', 'mall'],
  'bệnh viện': [106.7457, 10.8631, 'amenity', 'hospital'],
  'tân sơn nhất': [106.6563, 10.818, 'aeroway', 'aerodrome'],
};

export interface FakeNetwork {
  fetch: FetchLike;
  nominatim: string[];
  osrm: string[];
  headers: Record<string, string>[];
}

/** Fake Nominatim + OSRM over one injected fetch. No real network. */
export function fakeNetwork(world: World = WORLD, osrmFails = false): FakeNetwork {
  const net: FakeNetwork = { fetch: undefined as never, nominatim: [], osrm: [], headers: [] };
  net.fetch = async (url, init) => {
    net.headers.push(init?.headers ?? {});
    const u = new URL(url);
    if (u.hostname.includes('nominatim')) {
      const q = (u.searchParams.get('q') ?? '').toLowerCase();
      net.nominatim.push(q);
      const key = Object.keys(world).find((k) => q.includes(k));
      const hit = key ? world[key] : undefined;
      const body = hit
        ? [
            {
              lat: String(hit[1]),
              lon: String(hit[0]),
              display_name: `Kết quả cho ${q}`,
              category: hit[2],
              type: hit[3],
              importance: 0.5,
            },
          ]
        : [];
      return { ok: true, status: 200, json: async () => body };
    }
    net.osrm.push(url);
    if (osrmFails) return { ok: false, status: 500, json: async () => ({}) };
    const m = /\/route\/v1\/\w+\/([\d.-]+),([\d.-]+);([\d.-]+),([\d.-]+)\?/.exec(url)!;
    const from: LngLat = [Number(m[1]), Number(m[2])];
    const to: LngLat = [Number(m[3]), Number(m[4])];
    const mid: LngLat = [(from[0] + to[0]) / 2 + 0.002, (from[1] + to[1]) / 2];
    return {
      ok: true,
      status: 200,
      json: async () => ({
        code: 'Ok',
        routes: [{ duration: 540, distance: 3000, geometry: { coordinates: [from, mid, to] } }],
      }),
    };
  };
  return net;
}

export interface FakeReply {
  stop_reason?: string;
  stop_details?: { type: 'refusal'; category: string | null } | null;
  parsed_output?: ScriptDraft | null;
  usage?: Partial<{
    input_tokens: number;
    output_tokens: number;
    cache_creation_input_tokens: number;
    cache_read_input_tokens: number;
  }>;
  model?: string;
}

export interface FakeAnthropic {
  client: Anthropic;
  parse: ReturnType<typeof vi.fn>;
}

/** Fake `Anthropic` whose `beta.messages.parse` returns the queued replies (or throws them). */
export function fakeAnthropic(replies: (FakeReply | Error)[]): FakeAnthropic {
  const queue = [...replies];
  const parse = vi.fn(async () => {
    const next = queue.shift();
    if (!next) throw new Error('fake Anthropic: no more replies queued');
    if (next instanceof Error) throw next;
    return {
      stop_reason: next.stop_reason ?? 'end_turn',
      stop_details: next.stop_details ?? null,
      parsed_output: next.parsed_output === undefined ? sakuraDraft() : next.parsed_output,
      model: next.model ?? 'claude-opus-5-5',
      usage: {
        input_tokens: 3000,
        output_tokens: 2500,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
        ...next.usage,
      },
    };
  });
  return { client: { beta: { messages: { parse } } } as unknown as Anthropic, parse };
}

/** Instant geocoder: no waiting. */
export const instant = { geocodeIntervalMs: 0 };
