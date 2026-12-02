import { describe, expect, it, vi } from 'vitest';
import { ApiClient, ApiRequestError, friendlyError } from '../src/lib/api.js';
import type { RenderView } from '../src/lib/api.js';
import { isTerminalState, pollRender } from '../src/lib/poll.js';

const KEY = 'secret-key-0123456789abcdef';

function respond(status: number, body: unknown): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
}

function client(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = (async (input: string, init: RequestInit) => {
    calls.push({ url: String(input), init });
    return handler(String(input), init);
  }) as unknown as typeof fetch;
  return {
    api: new ApiClient({ baseUrl: 'https://api.test/', apiKey: KEY, fetch: fetchFn }),
    calls,
  };
}

describe('ApiClient', () => {
  it('sends the key as a Bearer header only, never in the url or body, and omits cookies', async () => {
    const { api, calls } = client(() => respond(200, { projects: [] }));
    await api.listProjects();
    const call = calls[0]!;
    expect(call.url).toBe('https://api.test/projects?limit=100');
    expect((call.init.headers as Record<string, string>)['authorization']).toBe(`Bearer ${KEY}`);
    expect(call.url).not.toContain(KEY);
    expect(call.init.credentials).toBe('omit');
    expect(call.init.body).toBeUndefined();
  });

  it('sends JSON bodies with a content type', async () => {
    const { api, calls } = client(() => respond(201, { project: { id: 'x' }, warnings: [] }));
    await api.createProject({ name: 'A' });
    const h = calls[0]!.init.headers as Record<string, string>;
    expect(h['content-type']).toBe('application/json');
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ name: 'A' });
    expect(String(calls[0]!.init.body)).not.toContain(KEY);
  });

  it('never exposes the key when serialised or printed', () => {
    const { api } = client(() => respond(200, {}));
    expect(JSON.stringify(api)).not.toContain(KEY);
    expect(JSON.stringify(Object.keys(api))).not.toContain('apiKey_');
  });

  it('maps API errors to ApiRequestError with code, status and details', async () => {
    const { api } = client(() =>
      respond(422, {
        error: {
          code: 'invalid_spec',
          message: 'x',
          details: { issues: [{ path: 'a', message: 'b' }] },
        },
      }),
    );
    const err = await api.updateProject('p', { spec: {} }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiRequestError);
    expect(err).toMatchObject({ status: 422, code: 'invalid_spec' });
    expect((err as ApiRequestError).details).toEqual({ issues: [{ path: 'a', message: 'b' }] });
  });

  it('reports a network failure as isNetwork and a non-JSON page as bad_response', async () => {
    const down = new ApiClient({
      baseUrl: 'https://api.test',
      apiKey: KEY,
      fetch: (async () => {
        throw new TypeError('Failed to fetch');
      }) as unknown as typeof fetch,
    });
    const e1 = (await down.health().catch((e: unknown) => e)) as ApiRequestError;
    expect(e1.isNetwork).toBe(true);
    const { api } = client(() => respond(200, '<html>hello</html>'));
    const e2 = (await api.health().catch((e: unknown) => e)) as ApiRequestError;
    expect(e2.code).toBe('bad_response');
    const { api: api3 } = client(() => respond(404, '<html>nope</html>'));
    expect(((await api3.health().catch((e: unknown) => e)) as ApiRequestError).code).toBe(
      'http_error',
    );
  });

  it('health can be asked without the key', async () => {
    const { api, calls } = client(() => respond(200, { ok: true }));
    await api.health({ auth: false });
    expect((calls[0]!.init.headers as Record<string, string>)['authorization']).toBeUndefined();
  });

  it('builds the geo search query with near and radius', async () => {
    const { api, calls } = client(() => respond(200, { results: [] }));
    await api.searchPlaces('Thủ Đức', [106.7, 10.8], 5);
    const u = new URL(calls[0]!.url);
    expect(u.pathname).toBe('/geo/search');
    expect(u.searchParams.get('q')).toBe('Thủ Đức');
    expect(u.searchParams.get('near')).toBe('106.7,10.8');
    expect(u.searchParams.get('radiusKm')).toBe('5');
  });
});

describe('uploadAsset (XMLHttpRequest)', () => {
  class FakeXhr {
    static last: FakeXhr;
    upload: { onprogress: ((e: unknown) => void) | null } = { onprogress: null };
    headers: Record<string, string> = {};
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onabort: (() => void) | null = null;
    ontimeout: (() => void) | null = null;
    status = 0;
    responseText = '';
    responseType = '';
    method = '';
    url = '';
    body: unknown;
    constructor() {
      FakeXhr.last = this;
    }
    open(method: string, url: string) {
      this.method = method;
      this.url = url;
    }
    setRequestHeader(k: string, v: string) {
      this.headers[k.toLowerCase()] = v;
    }
    send(body: unknown) {
      this.body = body;
    }
    abort() {
      this.onabort?.();
    }
  }
  const make = () =>
    new ApiClient({
      baseUrl: 'https://api.test',
      apiKey: KEY,
      XMLHttpRequest: FakeXhr as unknown as typeof XMLHttpRequest,
    });
  const file = new File([new Uint8Array(10)], 'anh.png', { type: 'image/png' });

  it('posts multipart with the key, reports progress and resolves with the asset', async () => {
    const progress: number[] = [];
    const p = make().uploadAsset('p1', file, 'image', (e) => progress.push(e.loaded / e.total));
    const x = FakeXhr.last;
    expect(x.method).toBe('POST');
    expect(x.url).toBe('https://api.test/projects/p1/assets');
    expect(x.headers['authorization']).toBe(`Bearer ${KEY}`);
    expect(x.body).toBeInstanceOf(FormData);
    x.upload.onprogress?.({ lengthComputable: true, loaded: 5, total: 10 });
    x.status = 201;
    x.responseText = JSON.stringify({
      asset: { id: 'ast_1' },
      specAsset: { id: 'ast_1', url: 'asset:ast_1' },
    });
    x.onload?.();
    await expect(p).resolves.toMatchObject({ asset: { id: 'ast_1' } });
    expect(progress).toEqual([0.5]);
  });

  it('turns size / type errors of the API into ApiRequestError', async () => {
    const p = make().uploadAsset('p1', file, undefined);
    const x = FakeXhr.last;
    x.status = 415;
    x.responseText = JSON.stringify({ error: { code: 'unsupported_media_type', message: 'm' } });
    x.onload?.();
    const err = (await p.catch((e: unknown) => e)) as ApiRequestError;
    expect(err.code).toBe('unsupported_media_type');
    expect(friendlyError(err)).toMatch(/ảnh/);
  });

  it('network failure and abort', async () => {
    const p = make().uploadAsset('p1', file, undefined);
    FakeXhr.last.onerror?.();
    expect(((await p.catch((e: unknown) => e)) as ApiRequestError).isNetwork).toBe(true);
    const ac = new AbortController();
    const q = make().uploadAsset('p1', file, undefined, undefined, ac.signal);
    ac.abort();
    await expect(q).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('friendlyError', () => {
  it('explains network / CORS problems with the origin to allow', () => {
    const msg = friendlyError(new ApiRequestError(0, 'network', ''), {
      origin: 'https://web.test',
      baseUrl: 'https://api.test',
    });
    expect(msg).toMatch(/CORS_ALLOWED_ORIGINS/);
    expect(msg).toContain('https://web.test');
  });

  it('shows the "misconfigured" message clearly and names the secrets', () => {
    const msg = friendlyError(
      new ApiRequestError(
        500,
        'misconfigured',
        'Máy chủ chưa được cấu hình đúng: API_KEY chưa đặt hoặc ngắn hơn 16 ký tự',
      ),
    );
    expect(msg).toMatch(/chưa được cấu hình xong/);
    expect(msg).toContain('API_KEY chưa đặt');
    expect(msg).toMatch(/wrangler secret put/);
  });

  it('has Vietnamese text for the common codes and falls back to the server message', () => {
    expect(friendlyError(new ApiRequestError(401, 'unauthorized', 'x'))).toMatch(/Khoá API/);
    expect(friendlyError(new ApiRequestError(429, 'too_many_active_renders', 'x'))).toMatch(
      /quá nhiều/,
    );
    expect(
      friendlyError(new ApiRequestError(413, 'payload_too_large', 'x', { maxBytes: 26214400 })),
    ).toContain('25 MB');
    expect(friendlyError(new ApiRequestError(400, 'something_new', 'Thông điệp riêng'))).toBe(
      'Thông điệp riêng',
    );
    expect(friendlyError(new ApiRequestError(503, 'x', ''))).toMatch(/Máy chủ gặp lỗi/);
  });

  it('never prints a key', () => {
    expect(friendlyError(new ApiRequestError(401, 'unauthorized', `Bearer ${KEY}`))).not.toContain(
      KEY,
    );
  });
});

describe('pollRender (exponential backoff)', () => {
  const view = (state: RenderView['state'], progress: number): RenderView =>
    ({
      id: 'r',
      projectId: 'p',
      state,
      progress,
      outputs: {},
      info: null,
      error: null,
    }) as unknown as RenderView;

  it('stops at a final state; waits grow 1.5x while nothing changes and reset on progress', async () => {
    const seq = [
      view('queued', 0),
      view('queued', 0),
      view('queued', 0),
      view('rendering', 0.2),
      view('rendering', 0.2),
      view('done', 1),
    ];
    const waits: number[] = [];
    const seen: string[] = [];
    const last = await pollRender({
      fetchRender: async () => seq.shift() as RenderView,
      onUpdate: (r) => seen.push(`${r.state}:${r.progress}`),
      sleep: async (ms) => void waits.push(ms),
      startMs: 1000,
      maxMs: 4000,
    });
    expect(last?.state).toBe('done');
    expect(seen).toHaveLength(6);
    // after #1 (new) 1000, #2 same 1500, #3 same 2250, #4 changed 1000, #5 same 1500, #6 done: no wait
    expect(waits).toEqual([1000, 1500, 2250, 1000, 1500]);
  });

  it('caps the delay', async () => {
    let n = 0;
    const waits: number[] = [];
    await pollRender({
      fetchRender: async () => view(++n > 8 ? 'failed' : 'queued', 0),
      onUpdate: () => {},
      sleep: async (ms) => void waits.push(ms),
      startMs: 1000,
      maxMs: 3000,
    });
    expect(Math.max(...waits)).toBe(3000);
  });

  it('retries network errors with backoff, then gives up and reports', async () => {
    const waits: number[] = [];
    const onError = vi.fn();
    const result = await pollRender({
      fetchRender: async () => {
        throw new ApiRequestError(0, 'network', '');
      },
      onUpdate: () => {},
      onError,
      sleep: async (ms) => void waits.push(ms),
      maxFailures: 4,
      startMs: 1000,
    });
    expect(result).toBeUndefined();
    expect(onError).toHaveBeenCalledOnce();
    expect(waits).toEqual([1500, 2250, 3375]);
  });

  it('a transient error does not stop polling', async () => {
    const seq: (RenderView | Error)[] = [view('queued', 0), new Error('x'), view('done', 1)];
    const last = await pollRender({
      fetchRender: async () => {
        const next = seq.shift()!;
        if (next instanceof Error) throw next;
        return next;
      },
      onUpdate: () => {},
      sleep: async () => {},
    });
    expect(last?.state).toBe('done');
  });

  it('stops when aborted', async () => {
    const ac = new AbortController();
    let polls = 0;
    const p = pollRender({
      fetchRender: async () => view('queued', 0),
      onUpdate: () => {
        if (++polls === 2) ac.abort();
      },
      signal: ac.signal,
      sleep: async () => {},
    });
    await expect(p).resolves.toMatchObject({ state: 'queued' });
    expect(polls).toBe(2);
  });

  it('with fake timers it really waits between polls and stops after done', async () => {
    vi.useFakeTimers();
    try {
      const states = ['queued', 'rendering', 'done'] as const;
      let i = 0;
      const fetchRender = vi.fn(async () => view(states[i++] ?? 'done', i / 3));
      const promise = pollRender({ fetchRender, onUpdate: () => {}, startMs: 1000 });
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchRender).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(999);
      expect(fetchRender).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchRender).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1000);
      await expect(promise).resolves.toMatchObject({ state: 'done' });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(fetchRender).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('knows the final states', () => {
    expect(['done', 'failed', 'cancelled'].every((s) => isTerminalState(s as never))).toBe(true);
    expect(['queued', 'voiceover', 'rendering'].some((s) => isTerminalState(s as never))).toBe(
      false,
    );
  });
});
