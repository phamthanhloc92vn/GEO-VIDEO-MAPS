import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { exampleSpec } from '@geovideo/scene-spec';
import type { VideoSpec } from '@geovideo/scene-spec';
import { SceneForm } from '../src/components/SceneForm.js';
import { SceneList } from '../src/components/SceneList.js';
import { NumberField, ToastProvider } from '../src/components/ui.js';
import { RenderPanel } from '../src/components/RenderPanel.js';
import { ApiClient } from '../src/lib/api.js';
import type { RenderView } from '../src/lib/api.js';
import { STORAGE_KEY, loadCredentials } from '../src/lib/credentials.js';
import { editorReducer, initialEditorState } from '../src/lib/editor-state.js';
import { moveScene, updateScene } from '../src/lib/spec-edit.js';
import { checkSpec } from '../src/lib/spec-validate.js';
import { ConnectScreen } from '../src/screens/ConnectScreen.js';
import { NewProjectScreen } from '../src/screens/NewProjectScreen.js';
import { AuthProvider } from '../src/state/auth.js';

const base = (): VideoSpec => structuredClone(exampleSpec);
const KEY = 'dev-key-0123456789abcdef';

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status });
}

beforeEach(() => {
  window.location.hash = '';
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------- connect + key storage

describe('ConnectScreen', () => {
  function stubApi(handler: (url: string, init?: RequestInit) => Response) {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        calls.push(`${init?.method ?? 'GET'} ${input}`);
        return handler(String(input), init);
      }),
    );
    return calls;
  }
  const renderConnect = () =>
    render(
      <ToastProvider>
        <AuthProvider>
          <ConnectScreen />
        </AuthProvider>
      </ToastProvider>,
    );

  async function fill(user: ReturnType<typeof userEvent.setup>, remember = false) {
    const url = screen.getByLabelText('Địa chỉ API');
    await user.clear(url);
    await user.type(url, 'https://api.test');
    await user.type(screen.getByLabelText('Khoá API'), KEY);
    if (remember) await user.click(screen.getByLabelText(/Nhớ trên máy này/));
    await user.click(screen.getByRole('button', { name: 'Kết nối' }));
  }

  it('tests /health and an authed call, then keeps the key in sessionStorage only', async () => {
    const calls = stubApi((url) =>
      url.endsWith('/health')
        ? json(200, { ok: true, service: 'geovideo-api' })
        : json(200, { projects: [] }),
    );
    const user = userEvent.setup();
    renderConnect();
    await fill(user);
    await waitFor(() => expect(loadCredentials()).not.toBeNull());
    expect(calls[0]).toBe('GET https://api.test/health');
    expect(calls.some((c) => c === 'GET https://api.test/projects?limit=100')).toBe(true);
    expect(window.sessionStorage.getItem(STORAGE_KEY)).toContain(KEY);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(window.location.hash).toBe('#/projects');
    expect(document.body.textContent).not.toContain(KEY);
  });

  it('"nhớ trên máy này" uses localStorage', async () => {
    stubApi((url) =>
      url.endsWith('/health') ? json(200, { ok: true }) : json(200, { projects: [] }),
    );
    const user = userEvent.setup();
    renderConnect();
    await fill(user, true);
    await waitFor(() => expect(window.localStorage.getItem(STORAGE_KEY)).toContain(KEY));
    expect(window.sessionStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('shows the "misconfigured" answer of the API clearly and stores nothing', async () => {
    stubApi((url) =>
      url.endsWith('/health')
        ? json(200, { ok: true })
        : json(500, {
            error: {
              code: 'misconfigured',
              message: 'Máy chủ chưa được cấu hình đúng: API_KEY chưa đặt hoặc ngắn hơn 16 ký tự',
            },
          }),
    );
    const user = userEvent.setup();
    renderConnect();
    await fill(user);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/chưa được cấu hình xong/);
    expect(alert.textContent).toMatch(/API_KEY chưa đặt/);
    expect(loadCredentials()).toBeNull();
  });

  it('reports a wrong key and a network failure with next steps', async () => {
    stubApi((url) =>
      url.endsWith('/health')
        ? json(200, { ok: true })
        : json(401, { error: { code: 'unauthorized', message: 'x' } }),
    );
    const user = userEvent.setup();
    const { unmount } = renderConnect();
    await fill(user);
    expect((await screen.findByRole('alert')).textContent).toMatch(/Khoá API sai/);
    unmount();

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))),
    );
    renderConnect();
    await fill(user);
    expect((await screen.findByRole('alert')).textContent).toMatch(/CORS_ALLOWED_ORIGINS/);
  });

  it('logout wipes the key from both stores', async () => {
    stubApi((url) =>
      url.endsWith('/health') ? json(200, { ok: true }) : json(200, { projects: [] }),
    );
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ baseUrl: 'https://api.test', apiKey: KEY }),
    );
    window.sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ baseUrl: 'https://api.test', apiKey: KEY }),
    );
    window.localStorage.setItem(
      'geovideo.draft.v1.x|p',
      JSON.stringify({ name: 'a', spec: {}, savedAt: 1 }),
    );
    const user = userEvent.setup();
    renderConnect();
    await user.click(await screen.findByRole('button', { name: 'Đăng xuất' }));
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(window.sessionStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(window.localStorage.getItem('geovideo.draft.v1.x|p')).toBeNull();
  });
});

// ---------------------------------------------------------------- import screen

describe('NewProjectScreen: import JSON', () => {
  it('shows each problem with its place, blocks creation, then accepts the fixed spec', async () => {
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <AuthProvider>
          <NewProjectScreen />
        </AuthProvider>
      </ToastProvider>,
    );
    await user.click(screen.getByRole('tab', { name: 'Nhập VideoSpec JSON' }));
    const area = screen.getByLabelText('Nội dung JSON');
    const broken = structuredClone(exampleSpec) as any;
    broken.scenes[0].target = [500, 10];
    broken.scenes[7].qrUrl = 'abc';
    fireEvent.change(area, { target: { value: JSON.stringify(broken) } });
    const list = await screen.findByRole('list', { name: 'Danh sách lỗi' });
    expect(within(list).getByText('scenes.0.target.0')).toBeTruthy();
    expect(within(list).getByText(/Scene 1 \(Địa cầu zoom vào dự án\)/)).toBeTruthy();
    expect(within(list).getByText('scenes.7.qrUrl')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Tạo dự án từ JSON' }) as HTMLButtonElement).disabled,
    ).toBe(true);

    fireEvent.change(area, { target: { value: JSON.stringify(exampleSpec) } });
    expect(await screen.findByText('VideoSpec hợp lệ')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Tạo dự án từ JSON' }) as HTMLButtonElement).disabled,
    ).toBe(false);

    fireEvent.change(area, { target: { value: '{ not json' } });
    expect(await screen.findByText(/Không đọc được JSON/)).toBeTruthy();
  });
});

// ---------------------------------------------------------------- scene list + forms

describe('SceneList', () => {
  function Harness({ onSpec }: { onSpec?: (s: VideoSpec) => void }) {
    const [spec, setSpec] = useState(base());
    const [sel, setSel] = useState('intro-globe');
    const set = (s: VideoSpec) => {
      setSpec(s);
      onSpec?.(s);
    };
    return (
      <SceneList
        spec={spec}
        selectedId={sel}
        invalidIds={new Set()}
        onSelect={setSel}
        onMove={(a, b) => set(moveScene(spec, a, b))}
        onAdd={() => undefined}
        onDuplicate={() => undefined}
        onDelete={() => undefined}
      />
    );
  }

  it('lists the scenes with type and duration, marks the selected one and reorders with the buttons', async () => {
    const user = userEvent.setup();
    let latest: VideoSpec | null = null;
    render(<Harness onSpec={(s) => (latest = s)} />);
    const items = screen.getAllByRole('listitem').filter((li) => li.classList.contains('stop'));
    expect(items).toHaveLength(8);
    expect(items[0]?.getAttribute('aria-current')).toBe('true');
    await user.click(items[3] as HTMLElement);
    expect(items[3]?.getAttribute('aria-current')).toBe('true');
    await user.click(within(items[3] as HTMLElement).getByRole('button', { name: 'Chuyển lên' }));
    expect((latest as VideoSpec | null)?.scenes[2]?.id).toBe('amenities');
    expect(checkSpec(latest).ok).toBe(true);
  });

  it('opens the add menu and disables photo scenes when there is no image', async () => {
    const user = userEvent.setup();
    const spec = { ...base(), assets: [] as VideoSpec['assets'] };
    delete (spec.brand as { logoAssetId?: string }).logoAssetId;
    render(
      <SceneList
        spec={spec}
        selectedId="intro-globe"
        invalidIds={new Set()}
        onSelect={() => {}}
        onMove={() => {}}
        onAdd={() => {}}
        onDuplicate={() => {}}
        onDelete={() => {}}
      />,
    );
    await user.click(screen.getByRole('button', { name: /Thêm/ }));
    const photo = screen.getByRole('menuitem', { name: /Ảnh dự án/ }) as HTMLButtonElement;
    expect(photo.disabled).toBe(true);
    expect(
      (screen.getByRole('menuitem', { name: /Giá bán và liên hệ/ }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });
});

describe('SceneForm', () => {
  function Form({ id, onChange }: { id: string; onChange: (s: VideoSpec) => void }) {
    const [spec, setSpec] = useState(base());
    const index = spec.scenes.findIndex((s) => s.id === id);
    const scene = spec.scenes[index]!;
    const issues = (() => {
      const c = checkSpec(spec);
      return c.ok ? [] : c.issues.filter((i) => i.sceneId === id);
    })();
    return (
      <ToastProvider>
        <AuthProvider>
          <SceneForm
            spec={spec}
            scene={scene}
            index={index}
            issues={issues}
            uploaded={[]}
            onPatch={(patch) => {
              const next = updateScene(spec, id, patch);
              setSpec(next);
              onChange(next);
            }}
            onReplace={() => {}}
            onOpenAssets={() => {}}
            onResolveRoutes={async () => 'ok'}
          />
        </AuthProvider>
      </ToastProvider>
    );
  }

  it('narration: shows words per second and turns red when too fast, with a one-click fix', async () => {
    const user = userEvent.setup();
    let latest: VideoSpec = base();
    render(<Form id="cta" onChange={(s) => (latest = s)} />);
    const box = screen.getByLabelText(/Nội dung giọng đọc/);
    expect(screen.getByText(/vừa tốc độ đọc|hơi nhanh/)).toBeTruthy();
    fireEvent.change(box, { target: { value: Array.from({ length: 30 }, () => 'từ').join(' ') } });
    expect(await screen.findByText(/quá nhanh/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /Kéo dài cảnh tới 12 giây/ }));
    expect(latest.scenes.at(-1)?.durationSec).toBe(12);
    expect(checkSpec(latest).ok).toBe(true);
  });

  it('cta: empty price removes the key, a url without scheme gets https on blur', async () => {
    const user = userEvent.setup();
    let latest: VideoSpec = base();
    render(<Form id="cta" onChange={(s) => (latest = s)} />);
    await user.clear(screen.getByLabelText('Giá'));
    expect(latest.scenes.at(-1) && 'priceText' in (latest.scenes.at(-1) as object)).toBe(false);
    const qr = screen.getByLabelText('Đường dẫn cho mã QR');
    await user.clear(qr);
    await user.type(qr, 'nhadat.vn/du-an');
    await user.tab();
    const cta = latest.scenes.at(-1);
    expect(cta?.type === 'price_cta' && cta.qrUrl).toBe('https://nhadat.vn/du-an');
    expect(checkSpec(latest).ok).toBe(true);
  });

  it('duration: invalid text is flagged and not applied; a valid one is', async () => {
    const user = userEvent.setup();
    let latest: VideoSpec = base();
    render(<Form id="location" onChange={(s) => (latest = s)} />);
    const dur = screen.getByLabelText('Thời lượng');
    await user.clear(dur);
    await user.type(dur, '500');
    expect(latest.scenes[1]?.durationSec).toBe(50); // "50" was valid on the way; "500" is out of range and not applied
    expect(dur.getAttribute('aria-invalid')).toBe('true');
    await user.clear(dur);
    await user.type(dur, '10,5');
    expect(latest.scenes[1]?.durationSec).toBe(10.5);
  });

  it('radius rings: typed text becomes a sorted list, empty clears it', async () => {
    const user = userEvent.setup();
    let latest: VideoSpec = base();
    render(<Form id="location" onChange={(s) => (latest = s)} />);
    const rings = screen.getByLabelText('Vòng bán kính (km)');
    await user.clear(rings);
    await user.type(rings, '5, 2, 0,5');
    const loc = latest.scenes[1];
    expect(loc?.type === 'location_highlight' && loc.showRadiusKm).toEqual([0.5, 2, 5]);
    await user.clear(rings);
    expect(latest.scenes[1] && 'showRadiusKm' in latest.scenes[1]).toBe(false);
  });

  it('connectivity: changing a destination mode drops its stale route', async () => {
    const user = userEvent.setup();
    let latest: VideoSpec = base();
    render(<Form id="connectivity" onChange={(s) => (latest = s)} />);
    const selects = screen.getAllByLabelText('Đi bằng');
    await user.selectOptions(selects[0] as HTMLElement, 'drive');
    const conn = latest.scenes.find((s) => s.type === 'connectivity');
    expect(conn?.type === 'connectivity' && conn.destinations[0]?.route).toBeUndefined();
    expect(conn?.type === 'connectivity' && conn.destinations[1]?.route).toBeDefined();
    expect(checkSpec(latest).ok).toBe(true);
  });

  it('amenities: add and remove items stay valid', async () => {
    const user = userEvent.setup();
    let latest: VideoSpec = base();
    render(<Form id="amenities" onChange={(s) => (latest = s)} />);
    await user.click(screen.getByRole('button', { name: 'Thêm tiện ích' }));
    const am = latest.scenes.find((s) => s.id === 'amenities');
    expect(am?.type === 'amenities_grid' && am.items).toHaveLength(7);
    await user.click(screen.getAllByRole('button', { name: 'Xoá tiện ích' })[0] as HTMLElement);
    expect(checkSpec(latest).ok).toBe(true);
  });

  it('shows the schema issue next to the field', () => {
    const spec = base();
    const broken = updateScene(spec, 'cta', { headline: '' });
    const c = checkSpec(broken);
    expect(c.ok).toBe(false);
    const issues = c.ok ? [] : c.issues.filter((i) => i.sceneId === 'cta');
    render(
      <ToastProvider>
        <AuthProvider>
          <SceneForm
            spec={broken}
            scene={broken.scenes.at(-1)!}
            index={7}
            issues={issues}
            uploaded={[]}
            onPatch={() => {}}
            onReplace={() => {}}
            onOpenAssets={() => {}}
            onResolveRoutes={async () => ''}
          />
        </AuthProvider>
      </ToastProvider>,
    );
    expect(screen.getByText('Cảnh này cần sửa')).toBeTruthy();
    expect(screen.getAllByText(/Cần ít nhất 1|Giá trị quá nhỏ|Thiếu/).length).toBeGreaterThan(0);
  });
});

describe('NumberField', () => {
  it('lets people type "1," on the way to "1,5" without losing it', async () => {
    const user = userEvent.setup();
    const seen: (number | undefined)[] = [];
    function Host() {
      const [v, setV] = useState<number | undefined>(2);
      return (
        <NumberField
          label="Số"
          value={v}
          min={0}
          max={10}
          onChange={(n) => {
            seen.push(n);
            setV(n);
          }}
        />
      );
    }
    render(<Host />);
    const input = screen.getByLabelText('Số') as HTMLInputElement;
    await user.clear(input);
    await user.type(input, '1,5');
    expect(input.value).toBe('1,5');
    expect(seen.at(-1)).toBe(1.5);
    await user.tab();
    expect(input.value).toBe('1,5');
  });
});

// ---------------------------------------------------------------- editor state

describe('editor state (undo / redo)', () => {
  it('undoes and redoes, and coalesces typing in one field into one step', () => {
    const spec = base();
    let s = initialEditorState({ spec, name: 'A' });
    s = editorReducer(s, { type: 'edit', patch: { name: 'AB' }, key: 'name', at: 1000 });
    s = editorReducer(s, { type: 'edit', patch: { name: 'ABC' }, key: 'name', at: 1200 });
    s = editorReducer(s, { type: 'edit', patch: { name: 'ABCD' }, key: 'name', at: 1400 });
    expect(s.past).toHaveLength(1);
    s = editorReducer(s, { type: 'edit', patch: { name: 'X' }, key: 'name', at: 5000 });
    expect(s.past).toHaveLength(2);
    s = editorReducer(s, { type: 'undo' });
    expect(s.present.name).toBe('ABCD');
    s = editorReducer(s, { type: 'undo' });
    expect(s.present.name).toBe('A');
    s = editorReducer(s, { type: 'redo' });
    expect(s.present.name).toBe('ABCD');
    // a new edit clears the redo stack
    s = editorReducer(s, { type: 'edit', patch: { name: 'Z' } });
    expect(s.future).toHaveLength(0);
    // identical edits are ignored
    expect(editorReducer(s, { type: 'edit', patch: { name: 'Z' } })).toBe(s);
  });
});

// ---------------------------------------------------------------- render panel

describe('RenderPanel', () => {
  const renderView = (state: RenderView['state'], extra: Partial<RenderView> = {}): RenderView => ({
    id: 'rnd_1',
    projectId: 'p',
    state,
    progress: state === 'done' ? 1 : 0.4,
    stage: 'Đang dựng',
    backend: 'local',
    quality: 'preview720',
    voiceover: true,
    cancelRequested: false,
    outputs: {},
    info: null,
    error: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    startedAt: null,
    finishedAt: null,
    ...extra,
  });

  function fakeApi(overrides: Partial<Record<keyof ApiClient, unknown>>) {
    return {
      baseUrl: 'https://api.test',
      listRenders: async () => [],
      ...overrides,
    } as unknown as ApiClient;
  }

  it('starts a render, polls it and shows the video and download buttons when done', async () => {
    const user = userEvent.setup();
    const created = vi.fn(async () => ({ renderId: 'rnd_1' }));
    let polls = 0;
    const getRender = vi.fn(async () => {
      polls++;
      return polls < 3
        ? renderView('rendering')
        : renderView('done', {
            outputs: {
              mp4: {
                name: 'video.mp4',
                sizeBytes: 3_000_000,
                contentType: 'video/mp4',
                url: 'https://api.test/renders/rnd_1/files/video.mp4?sig=1',
              },
              srt: {
                name: 'subtitles.srt',
                sizeBytes: 900,
                contentType: 'x',
                url: 'https://api.test/renders/rnd_1/files/subtitles.srt?sig=1',
              },
            },
          });
    });
    render(
      <ToastProvider>
        <RenderPanel
          api={fakeApi({ createRender: created, getRender })}
          projectId="p"
          spec={base()}
          health={{ ok: true, tts: true }}
          valid
          dirty={false}
          ensureSaved={async () => true}
        />
      </ToastProvider>,
    );
    await user.click(await screen.findByRole('button', { name: 'Render video' }));
    expect(created).toHaveBeenCalledWith(
      'p',
      expect.objectContaining({ quality: 'preview720', voiceover: true, voiceProvider: 'piper' }),
    );
    expect(await screen.findByRole('progressbar', { name: 'Tiến độ render' })).toBeTruthy();
    expect(await screen.findByLabelText('Video đã render', {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Tải MP4/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Tải phụ đề SRT/ })).toBeTruthy();
  });

  it('blocks the render while the spec is invalid and saves first when dirty', async () => {
    const user = userEvent.setup();
    const { unmount } = render(
      <ToastProvider>
        <RenderPanel
          api={fakeApi({})}
          projectId="p"
          spec={base()}
          health={null}
          valid={false}
          dirty={false}
          ensureSaved={async () => true}
        />
      </ToastProvider>,
    );
    expect(
      ((await screen.findByRole('button', { name: 'Render video' })) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.getByText(/Video còn lỗi nên chưa thể render/)).toBeTruthy();
    unmount();

    const ensureSaved = vi.fn(async () => false);
    const createRender = vi.fn();
    render(
      <ToastProvider>
        <RenderPanel
          api={fakeApi({ createRender })}
          projectId="p"
          spec={base()}
          health={null}
          valid
          dirty
          ensureSaved={ensureSaved}
        />
      </ToastProvider>,
    );
    await user.click(await screen.findByRole('button', { name: 'Lưu và render' }));
    expect(ensureSaved).toHaveBeenCalled();
    expect(createRender).not.toHaveBeenCalled(); // the save failed: nothing is rendered from stale data
  });

  it('turns voice-over off and explains when the server has no TTS', async () => {
    render(
      <ToastProvider>
        <RenderPanel
          api={fakeApi({})}
          projectId="p"
          spec={base()}
          health={{ ok: true, tts: false }}
          valid
          dirty={false}
          ensureSaved={async () => true}
        />
      </ToastProvider>,
    );
    expect(await screen.findByText(/chưa cấu hình dịch vụ giọng đọc/)).toBeTruthy();
    expect((screen.getByLabelText('Có lời đọc tiếng Việt') as HTMLInputElement).checked).toBe(
      false,
    );
  });

  it('shows the failure message of a failed render', async () => {
    const failed = renderView('failed', {
      error: { code: 'render_failed', message: 'Chrome bị lỗi' },
    });
    render(
      <ToastProvider>
        <RenderPanel
          api={fakeApi({ listRenders: async () => [failed] })}
          projectId="p"
          spec={base()}
          health={null}
          valid
          dirty={false}
          ensureSaved={async () => true}
        />
      </ToastProvider>,
    );
    expect(await screen.findByText('Chrome bị lỗi')).toBeTruthy();
  });
});

describe('api client sanity in components', () => {
  it('ApiClient.toJSON hides the key', () => {
    expect(JSON.stringify(new ApiClient({ baseUrl: 'https://a.test', apiKey: KEY }))).not.toContain(
      KEY,
    );
  });
});
