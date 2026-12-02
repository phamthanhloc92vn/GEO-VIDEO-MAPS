import { describe, expect, it } from 'vitest';
import Anthropic from '@anthropic-ai/sdk';
import { getTotalDurationSec } from '@geovideo/scene-spec';
import { addressQueries, generateVideoSpec } from '../src/generate.js';
import { formatSummary } from '../src/summary.js';
import {
  BriefError,
  CredentialsError,
  MaxTokensError,
  ProjectLocationError,
  RefusalError,
  SpecInvalidError,
} from '../src/errors.js';
import {
  PROJECT_LNGLAT,
  fakeAnthropic,
  fakeNetwork,
  instant,
  sakuraBrief,
  sakuraDraft,
  scene,
} from './helpers.js';

const H = new Headers();

describe('addressQueries', () => {
  it('drops leading parts but never goes down to a lone city name', () => {
    expect(addressQueries('12 Xa lộ Hà Nội, Linh Trung, Thủ Đức, TP.HCM')).toEqual([
      '12 Xa lộ Hà Nội, Linh Trung, Thủ Đức, TP.HCM',
      'Linh Trung, Thủ Đức, TP.HCM',
    ]);
    expect(addressQueries('Linh Trung, Thủ Đức')).toEqual(['Linh Trung, Thủ Đức']);
    expect(addressQueries('Một mình')).toEqual(['Một mình']);
  });
});

describe('generateVideoSpec: full pipeline with fakes', () => {
  it('geocodes, calls Claude once, routes, builds and validates', async () => {
    const net = fakeNetwork();
    const ai = fakeAnthropic([{}]);
    const res = await generateVideoSpec(sakuraBrief(), {
      anthropic: ai.client,
      fetch: net.fetch,
      ...instant,
    });

    expect(ai.parse).toHaveBeenCalledTimes(1);
    expect(res.claudeCalls).toBe(1);
    expect(res.usage).toMatchObject({ inputTokens: 3000, outputTokens: 2500 });
    expect(res.project).toMatchObject({ lngLat: PROJECT_LNGLAT, geocoded: true });
    expect(res.spec.scenes).toHaveLength(8);
    expect(Math.abs(getTotalDurationSec(res.spec) - 45)).toBeLessThan(2);

    // project geocode + 4 destinations; 4 OSRM routes
    expect(net.nominatim).toHaveLength(5);
    expect(net.osrm).toHaveLength(4);
    expect(net.nominatim[0]).toContain('linh trung');

    const conn = res.spec.scenes.find((s) => s.type === 'connectivity');
    if (conn?.type !== 'connectivity') throw new Error('no connectivity');
    expect(conn.destinations).toHaveLength(4);
    // 3000 m / 540 s from the fake OSRM: drive 9 min; the walk to the metro was > 1.5 km -> drive
    expect(conn.destinations.map((d) => d.travelMinutes)).toEqual([9, 9, 9, 9]);
    expect(conn.destinations[0]?.mode).toBe('drive');
    expect(conn.destinations[0]?.location).toEqual([106.7639, 10.8326]);
    expect(conn.destinations.every((d) => (d.route?.length ?? 0) >= 2)).toBe(true);
  });

  it('sends the brief to Claude as the only user message (first turn) with no URLs', async () => {
    const net = fakeNetwork();
    const ai = fakeAnthropic([{}]);
    await generateVideoSpec(sakuraBrief(), { anthropic: ai.client, fetch: net.fetch, ...instant });
    const params = ai.parse.mock.calls[0]![0] as { messages: { role: string; content: string }[] };
    expect(params.messages).toHaveLength(1);
    expect(params.messages[0]?.content).toContain('Sakura Riverside');
    expect(params.messages[0]?.content).not.toContain('sample/');
  });

  it('sends only place text to Nominatim and only coordinates to OSRM, with a clean User-Agent', async () => {
    const net = fakeNetwork();
    await generateVideoSpec(sakuraBrief(), {
      anthropic: fakeAnthropic([{}]).client,
      fetch: net.fetch,
      ...instant,
    });
    for (const q of net.nominatim) expect(q).not.toMatch(/0900|2,8 tỷ|hotline/i);
    for (const url of net.osrm) expect(url).toMatch(/\/route\/v1\/\w+\/[\d.,;-]+\?/);
    for (const h of net.headers) expect(h['User-Agent']).toMatch(/^geovideo-maps\/0\.1 \(\+https:/);
  });

  it('skips geocoding the project when `location` is given', async () => {
    const net = fakeNetwork();
    const res = await generateVideoSpec(sakuraBrief({ location: [106.8, 10.9] }), {
      anthropic: fakeAnthropic([{}]).client,
      fetch: net.fetch,
      ...instant,
    });
    expect(res.project).toMatchObject({ lngLat: [106.8, 10.9], geocoded: false });
    expect(net.nominatim).toHaveLength(4); // destinations only
    expect(res.spec.project.location).toEqual([106.8, 10.9]);
  });

  it('retries a coarser address when the full one is not found', async () => {
    const net = fakeNetwork({ 'linh trung': [106.76, 10.85, 'boundary', 'administrative'] });
    // the first (most precise) lookup finds nothing
    let first = true;
    const realFetch = net.fetch;
    net.fetch = async (url, init) => {
      if (first) {
        first = false;
        net.nominatim.push(new URL(url).searchParams.get('q') ?? '');
        return { ok: true, status: 200, json: async () => [] };
      }
      return realFetch(url, init);
    };
    const res = await generateVideoSpec(
      sakuraBrief({
        address: 'Xa lộ Hà Nội, phường Linh Trung, TP. Thủ Đức, TP. Hồ Chí Minh',
        nearby: undefined,
      }),
      {
        draft: { title: 'x', scenes: [scene('globe_zoom_in'), scene('price_cta')] },
        fetch: net.fetch,
        ...instant,
      },
    );
    expect(net.nominatim).toHaveLength(2);
    expect(res.project.lngLat).toEqual([106.76, 10.85]);
  });

  it('fails clearly when the address cannot be geocoded', async () => {
    const net = fakeNetwork({});
    await expect(
      generateVideoSpec(sakuraBrief(), {
        anthropic: fakeAnthropic([{}]).client,
        fetch: net.fetch,
        ...instant,
      }),
    ).rejects.toBeInstanceOf(ProjectLocationError);
    // and Claude is not called (no tokens burnt) when the location is unknown
    const ai = fakeAnthropic([{}]);
    await expect(
      generateVideoSpec(sakuraBrief(), { anthropic: ai.client, fetch: net.fetch, ...instant }),
    ).rejects.toThrow(/location/);
    expect(ai.parse).not.toHaveBeenCalled();
  });

  it('reports a Nominatim outage for the project as ProjectLocationError', async () => {
    await expect(
      generateVideoSpec(sakuraBrief(), {
        anthropic: fakeAnthropic([{}]).client,
        fetch: async () => ({ ok: false, status: 503, json: async () => ({}) }),
        ...instant,
      }),
    ).rejects.toThrow(/503/);
  });

  it('rejects an invalid brief with the issue paths', async () => {
    await expect(
      generateVideoSpec({ name: '', address: 'x', description: 'y' } as never, {
        anthropic: fakeAnthropic([]).client,
      }),
    ).rejects.toBeInstanceOf(BriefError);
  });
});

describe('generateVideoSpec: geodata degradation', () => {
  it('drops destinations the geocoder cannot find and keeps the scene with the rest', async () => {
    const net = fakeNetwork({
      'linh trung': [106.7655, 10.8467, 'highway', 'primary'],
      vincom: [106.7406, 10.802, 'shop', 'mall'],
    });
    const res = await generateVideoSpec(sakuraBrief(), {
      anthropic: fakeAnthropic([{}]).client,
      fetch: net.fetch,
      ...instant,
    });
    const conn = res.spec.scenes.find((s) => s.type === 'connectivity');
    expect(conn?.type === 'connectivity' && conn.destinations.map((d) => d.name)).toEqual([
      'Vincom Mega Mall Thảo Điền',
    ]);
    expect(res.destinations.filter((d) => d.lngLat === null)).toHaveLength(3);
    expect(res.warnings.join(' ')).toMatch(/không tìm thấy toạ độ/);
  });

  it('drops the connectivity scene when none are found', async () => {
    const net = fakeNetwork({ 'linh trung': [106.7655, 10.8467, 'highway', 'primary'] });
    const res = await generateVideoSpec(sakuraBrief(), {
      anthropic: fakeAnthropic([{}]).client,
      fetch: net.fetch,
      ...instant,
    });
    expect(res.spec.scenes.map((s) => s.type)).not.toContain('connectivity');
  });

  it('keeps destinations without a route (arc fallback) when OSRM fails, with warnings', async () => {
    const net = fakeNetwork(undefined, true);
    const res = await generateVideoSpec(sakuraBrief(), {
      anthropic: fakeAnthropic([{}]).client,
      fetch: net.fetch,
      ...instant,
    });
    const conn = res.spec.scenes.find((s) => s.type === 'connectivity');
    if (conn?.type !== 'connectivity') throw new Error('x');
    expect(conn.destinations).toHaveLength(4);
    for (const d of conn.destinations) {
      expect(d.route).toBeUndefined();
      expect(d.travelMinutes).toBeUndefined();
    }
    expect(res.warnings.filter((w) => /đường đi/.test(w))).toHaveLength(4);
  });

  it('does not geocode the same place twice for two draft entries with the same position', async () => {
    const net = fakeNetwork();
    const draft = sakuraDraft();
    const conn = draft.scenes.find((s) => s.kind === 'connectivity')!;
    conn.destinations = [
      conn.destinations![1]!,
      { ...conn.destinations![1]!, name: 'Vincom (lặp)' },
    ];
    const res = await generateVideoSpec(sakuraBrief(), { draft, fetch: net.fetch, ...instant });
    const c = res.spec.scenes.find((s) => s.type === 'connectivity');
    expect(c?.type === 'connectivity' && c.destinations).toHaveLength(1);
    expect(res.warnings.join(' ')).toMatch(/trùng vị trí/);
  });
});

describe('generateVideoSpec: --draft (no Claude)', () => {
  it('builds from a given draft without an Anthropic client and without a repair round', async () => {
    const net = fakeNetwork();
    const res = await generateVideoSpec(sakuraBrief(), {
      draft: sakuraDraft(),
      fetch: net.fetch,
      ...instant,
    });
    expect(res.claudeCalls).toBe(0);
    expect(res.usage.inputTokens).toBe(0);
    expect(res.spec.scenes).toHaveLength(8);
  });

  it('throws when neither a draft nor a client is available', async () => {
    await expect(
      generateVideoSpec(sakuraBrief({ location: PROJECT_LNGLAT }), { ...instant }),
    ).rejects.toThrow(/Anthropic client/);
  });
});

describe('generateVideoSpec: Claude failures', () => {
  const opts = (replies: Parameters<typeof fakeAnthropic>[0]) => ({
    anthropic: fakeAnthropic(replies).client,
    fetch: fakeNetwork().fetch,
    ...instant,
  });

  it('propagates a refusal as RefusalError (exit code 3)', async () => {
    const err = await generateVideoSpec(
      sakuraBrief(),
      opts([
        {
          stop_reason: 'refusal',
          stop_details: { type: 'refusal', category: 'cyber' },
          parsed_output: null,
        },
      ]),
    ).catch((e) => e);
    expect(err).toBeInstanceOf(RefusalError);
    expect(err.category).toBe('cyber');
    expect(err.exitCode).toBe(3);
  });

  it('propagates max_tokens as MaxTokensError', async () => {
    await expect(
      generateVideoSpec(sakuraBrief(), opts([{ stop_reason: 'max_tokens', parsed_output: null }])),
    ).rejects.toBeInstanceOf(MaxTokensError);
  });

  it('propagates an auth error as CredentialsError (exit code 2)', async () => {
    const err = await generateVideoSpec(
      sakuraBrief(),
      opts([new Anthropic.AuthenticationError(401, {}, 'invalid x-api-key', H)]),
    ).catch((e) => e);
    expect(err).toBeInstanceOf(CredentialsError);
    expect(err.exitCode).toBe(2);
    expect(err.message).toContain('ANTHROPIC_API_KEY');
  });
});

describe('generateVideoSpec: repair round', () => {
  // A draft the builder cannot turn into a valid spec: no scene survives (photo scene, no photos).
  const unusable = { title: 'x', scenes: [scene('photo_kenburns', { photoIndexes: [0] })] };

  it('sends the issues back (with the previous draft) and uses the corrected draft', async () => {
    const net = fakeNetwork();
    const ai = fakeAnthropic([{ parsed_output: unusable }, { parsed_output: sakuraDraft() }]);
    const res = await generateVideoSpec(sakuraBrief({ photos: undefined }), {
      anthropic: ai.client,
      fetch: net.fetch,
      ...instant,
    });
    expect(ai.parse).toHaveBeenCalledTimes(2);
    expect(res.claudeCalls).toBe(2);
    expect(res.usage.inputTokens).toBe(6000);
    expect(res.spec.scenes.length).toBeGreaterThan(1);

    const second = ai.parse.mock.calls[1]![0] as { messages: { role: string; content: string }[] };
    expect(second.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(JSON.parse(second.messages[1]!.content)).toEqual(unusable);
    expect(second.messages[2]!.content).toContain('scenes');
    expect(second.messages[2]!.content).toMatch(/could not turn your previous draft/);
  });

  it('does only ONE repair round: a second invalid draft throws SpecInvalidError (exit 1)', async () => {
    const ai = fakeAnthropic([{ parsed_output: unusable }, { parsed_output: unusable }, {}]);
    const err = await generateVideoSpec(sakuraBrief({ photos: undefined }), {
      anthropic: ai.client,
      fetch: fakeNetwork().fetch,
      ...instant,
    }).catch((e) => e);
    expect(err).toBeInstanceOf(SpecInvalidError);
    expect(err.exitCode).toBe(1);
    expect(err.issues.length).toBeGreaterThan(0);
    expect(ai.parse).toHaveBeenCalledTimes(2);
  });

  it('can be disabled with repair: false', async () => {
    const ai = fakeAnthropic([{ parsed_output: unusable }, {}]);
    await expect(
      generateVideoSpec(sakuraBrief({ photos: undefined }), {
        anthropic: ai.client,
        fetch: fakeNetwork().fetch,
        repair: false,
        ...instant,
      }),
    ).rejects.toBeInstanceOf(SpecInvalidError);
    expect(ai.parse).toHaveBeenCalledTimes(1);
  });

  it('does not re-geocode known places in the repair round (cache)', async () => {
    const net = fakeNetwork();
    const ai = fakeAnthropic([{ parsed_output: { title: 'x', scenes: [] } }, {}]);
    await generateVideoSpec(sakuraBrief(), { anthropic: ai.client, fetch: net.fetch, ...instant });
    // 1 project + 4 destinations, even though the destinations were looked up in both rounds
    expect(net.nominatim).toHaveLength(5);
  });
});

describe('generateVideoSpec: timing and logging', () => {
  it('waits between geocoder requests using the injected sleep (no real delay)', async () => {
    const net = fakeNetwork();
    let t = 0;
    const sleeps: number[] = [];
    await generateVideoSpec(sakuraBrief(), {
      anthropic: fakeAnthropic([{}]).client,
      fetch: net.fetch,
      sleep: async (ms) => {
        sleeps.push(ms);
        t += ms;
      },
      now: () => t,
    });
    expect(sleeps.length).toBe(4); // 5 geocodes -> 4 waits
    expect(sleeps.every((ms) => ms >= 1000)).toBe(true);
  });

  it('logs progress lines and token usage', async () => {
    const lines: string[] = [];
    await generateVideoSpec(sakuraBrief(), {
      anthropic: fakeAnthropic([{ usage: { cache_read_input_tokens: 1234 } }]).client,
      fetch: fakeNetwork().fetch,
      log: (m) => lines.push(m),
      ...instant,
    });
    expect(lines.some((l) => l.includes('Gọi Claude (claude-opus-5-5'))).toBe(true);
    expect(lines.some((l) => l.includes('đọc cache 1234'))).toBe(true);
  });
});

describe('formatSummary', () => {
  it('prints scenes, narration, destinations and token usage in Vietnamese', async () => {
    const res = await generateVideoSpec(sakuraBrief(), {
      anthropic: fakeAnthropic([{ usage: { cache_read_input_tokens: 2000 } }]).client,
      fetch: fakeNetwork().fetch,
      ...instant,
    });
    const text = formatSummary(res);
    expect(text).toContain('Kịch bản: Sakura Riverside');
    expect(text).toContain('8 scene');
    expect(text).toContain('Kết nối');
    expect(text).toContain('Chào mừng bạn đến với Sakura Riverside');
    expect(text).toContain('9 phút');
    expect(text).toMatch(/3\.000 token vào, 2\.500 token ra/);
    expect(text).toContain('đọc 2.000');
  });

  it('says so when Claude was not called', async () => {
    const res = await generateVideoSpec(sakuraBrief(), {
      draft: sakuraDraft(),
      fetch: fakeNetwork().fetch,
      ...instant,
    });
    expect(formatSummary(res)).toContain('Không gọi Claude');
  });
});
