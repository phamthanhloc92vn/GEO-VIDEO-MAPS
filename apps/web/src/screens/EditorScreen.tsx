import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import type { Scene, SceneType, VideoSpec } from '@geovideo/scene-spec';
import { getSceneTimeline } from '@geovideo/scene-spec';
import { AssetsPanel } from '../components/AssetsPanel.js';
import { Icon } from '../components/icons.js';
import type { PreviewHandle } from '../components/PreviewPlayer.js';
import { ProjectPanel } from '../components/ProjectPanel.js';
import { RenderPanel } from '../components/RenderPanel.js';
import { SceneForm } from '../components/SceneForm.js';
import { SceneList } from '../components/SceneList.js';
import { Banner, Button, Spinner, useToast } from '../components/ui.js';
import { ApiRequestError, friendlyError } from '../lib/api.js';
import type { ApiClient, AssetView, ProjectRecord } from '../lib/api.js';
import { clearDraft, draftKey, loadDraft, saveDraft } from '../lib/drafts.js';
import type { Draft } from '../lib/drafts.js';
import { editorReducer, initialEditorState } from '../lib/editor-state.js';
import { formatDuration, formatRelative } from '../lib/format.js';
import { hrefTo, navigate, setNavigationBlocker } from '../lib/router.js';
import { toPreviewSpec } from '../lib/preview-spec.js';
import {
  addAsset,
  addScene,
  deleteScene,
  duplicateScene,
  moveScene,
  replaceScene,
  totalSeconds,
  updateAudio,
  updateBrand,
  updateScene,
} from '../lib/spec-edit.js';
import type { ScenePatch } from '../lib/spec-edit.js';
import { checkSpec, issuesFromApi } from '../lib/spec-validate.js';
import type { SpecIssue } from '../lib/spec-validate.js';
import { useAuth } from '../state/auth.js';
import { IssueList, NOTICE_KEY } from './NewProjectScreen.js';

const PreviewPlayer = lazy(() => import('../components/PreviewPlayer.js'));

type Tab = 'scene' | 'project' | 'assets' | 'render';

// ------------------------------------------------------------------ loader

export default function EditorScreen({ projectId }: { projectId: string }) {
  const { api, creds } = useAuth();
  const [state, setState] = useState<
    | { status: 'loading' }
    | { status: 'error'; message: string; notFound: boolean }
    | { status: 'ready'; project: ProjectRecord; assets: AssetView[] }
  >({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!api) return;
    const ac = new AbortController();
    setState({ status: 'loading' });
    api
      .getProject(projectId, ac.signal)
      .then((r) => setState({ status: 'ready', project: r.project, assets: r.assets }))
      .catch((e: unknown) => {
        if (ac.signal.aborted) return;
        setState({
          status: 'error',
          notFound: e instanceof ApiRequestError && e.status === 404,
          message: friendlyError(e, { origin: window.location.origin, baseUrl: api.baseUrl }),
        });
      });
    return () => ac.abort();
  }, [api, projectId, attempt]);

  if (!api || !creds) return null;
  if (state.status === 'loading') {
    return (
      <div className="page">
        <Spinner label="Đang tải dự án..." />
      </div>
    );
  }
  if (state.status === 'error') {
    return (
      <div className="page">
        <Banner
          kind="error"
          title={state.notFound ? 'Không tìm thấy dự án' : 'Không mở được dự án'}
          actions={
            <>
              {!state.notFound ? (
                <Button size="sm" onClick={() => setAttempt((n) => n + 1)}>
                  Thử lại
                </Button>
              ) : null}
              <Button size="sm" onClick={() => navigate('/projects')}>
                Về danh sách dự án
              </Button>
            </>
          }
        >
          {state.message}
        </Banner>
      </div>
    );
  }
  return (
    <EditorView
      key={state.project.id}
      api={api}
      apiBase={creds.baseUrl}
      project={state.project}
      initialAssets={state.assets}
    />
  );
}

// ------------------------------------------------------------------ helpers

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement &&
  (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));

/** Playhead + clickable scene segments: the timeline drawn as the same route as the scene list. */
function RouteStrip({
  spec,
  selectedId,
  invalidIds,
  frameSink,
  onSelect,
}: {
  spec: VideoSpec;
  selectedId: string;
  invalidIds: ReadonlySet<string>;
  frameSink: React.RefObject<((frame: number) => void) | null>;
  onSelect: (id: string) => void;
}) {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    frameSink.current = setFrame;
    return () => {
      frameSink.current = null;
    };
  }, [frameSink]);
  const timeline = useMemo(() => getSceneTimeline(spec), [spec]);
  const total = timeline.at(-1)?.endSec ?? 0;
  const sec = frame / spec.meta.fps;
  const pct = total > 0 ? Math.min(100, (sec / total) * 100) : 0;
  return (
    <div className="strip">
      <div className="track" role="group" aria-label="Dòng thời gian các cảnh">
        {spec.scenes.map((s, i) => {
          const t = timeline[i];
          const width = t ? t.endSec - t.startSec : s.durationSec;
          return (
            <button
              type="button"
              key={s.id}
              className={`seg${invalidIds.has(s.id) ? ' invalid' : ''}`}
              style={{ flexGrow: width }}
              aria-current={s.id === selectedId}
              aria-label={`Cảnh ${i + 1}, ${s.durationSec} giây`}
              title={`Cảnh ${i + 1} · ${s.durationSec} giây`}
              onClick={() => onSelect(s.id)}
            >
              {i + 1}
            </button>
          );
        })}
      </div>
      <div className="playhead" style={{ left: `${pct}%` }} aria-hidden="true" />
      <div className="total">
        <span>
          {Math.floor(sec / 60)}:{String(Math.floor(sec % 60)).padStart(2, '0')}
        </span>
        <span>Tổng {formatDuration(total)}</span>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ the editor

function EditorView({
  api,
  apiBase,
  project,
  initialAssets,
}: {
  api: ApiClient;
  apiBase: string;
  project: ProjectRecord;
  initialAssets: AssetView[];
}) {
  const { health } = useAuth();
  const toast = useToast();
  const key = draftKey(apiBase, project.id);
  const [doc, dispatch] = useReducer(
    editorReducer,
    { spec: project.spec, name: project.name },
    initialEditorState,
  );
  const { spec, name } = doc.present;
  const [uploaded, setUploaded] = useState<AssetView[]>(initialAssets);
  const [selectedId, setSelectedId] = useState(project.spec.scenes[0]?.id ?? '');
  const [tab, setTab] = useState<Tab>('scene');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState({
    json: JSON.stringify(project.spec),
    name: project.name,
    updatedAt: project.updatedAt,
  });
  const [saveError, setSaveError] = useState<{ message: string; issues: SpecIssue[] } | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [showAllIssues, setShowAllIssues] = useState(false);
  const [notices, setNotices] = useState<string[]>(() => {
    try {
      const raw = sessionStorage.getItem(NOTICE_KEY(project.id));
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const [draftOffer, setDraftOffer] = useState<Draft | null>(() => {
    const d = loadDraft(key);
    if (!d) return null;
    return JSON.stringify(d.spec) === JSON.stringify(project.spec) && d.name === project.name
      ? null
      : d;
  });
  const handle = useRef<PreviewHandle>(null);
  const frameSink = useRef<((frame: number) => void) | null>(null);
  const onFrame = useCallback((f: number) => frameSink.current?.(f), []);

  // ---- validation (client side, same schema as the API) + the last valid spec for the player
  const check = useMemo(() => checkSpec(spec), [spec]);
  const lastValid = useRef<VideoSpec>(project.spec);
  if (check.ok) lastValid.current = check.spec;
  const valid = check.ok;
  const issues: SpecIssue[] = check.ok ? [] : check.issues;
  const warningsList = check.warnings;
  const invalidIds = useMemo(
    () => new Set(issues.flatMap((i) => (i.sceneId ? [i.sceneId] : []))),
    [issues],
  );
  const projectIssues = issues.filter((i) => !i.sceneId);

  const dirty = useMemo(
    () => JSON.stringify(spec) !== saved.json || name !== saved.name,
    [spec, name, saved],
  );

  useEffect(() => {
    if (!spec.scenes.some((s) => s.id === selectedId)) setSelectedId(spec.scenes[0]?.id ?? '');
  }, [spec, selectedId]);

  // ---- preview spec (debounced so typing does not rebuild the player on every key)
  const previewSource = useDebounced(lastValid.current, 350);
  const previewSpec = useMemo(
    () => toPreviewSpec(previewSource, uploaded),
    [previewSource, uploaded],
  );
  const dims = useMemo(() => {
    const { aspectRatio } = previewSpec.meta;
    return aspectRatio === '16:9' ? 16 / 9 : aspectRatio === '9:16' ? 9 / 16 : 1;
  }, [previewSpec.meta]);

  // ---- editing helpers
  const edit = useCallback(
    (next: VideoSpec, k?: string) =>
      dispatch({ type: 'edit', patch: { spec: next }, ...(k ? { key: k } : {}) }),
    [],
  );
  const selected = spec.scenes.find((s) => s.id === selectedId);
  const selectedIndex = spec.scenes.findIndex((s) => s.id === selectedId);

  const seekToScene = useCallback(
    (id: string) => {
      const i = previewSpec.scenes.findIndex((s) => s.id === id);
      const t = getSceneTimeline(previewSpec)[i];
      if (t) handle.current?.seekToFrame(t.startFrame + 1);
    },
    [previewSpec],
  );
  const select = useCallback(
    (id: string) => {
      setSelectedId(id);
      setTab((cur) => (cur === 'scene' || cur === 'assets' ? cur : 'scene'));
      seekToScene(id);
    },
    [seekToScene],
  );

  const docRef = useRef(doc.present);
  docRef.current = doc.present;
  const patchScene = useCallback((id: string, patch: ScenePatch, k?: string) => {
    dispatch({
      type: 'edit',
      patch: { spec: updateScene(docRef.current.spec, id, patch) },
      ...(k ? { key: k } : {}),
    });
    if (typeof patch['id'] === 'string' && patch['id'] !== id) setSelectedId(patch['id']);
  }, []);

  // ---- saving
  const save = useCallback(async (): Promise<boolean> => {
    const current = docRef.current;
    const parsed = checkSpec(current.spec);
    if (!parsed.ok) {
      toast(
        'Video còn lỗi nên chưa lưu được lên máy chủ. Bản nháp vẫn được giữ trên máy bạn.',
        'error',
      );
      return false;
    }
    if (current.name.trim() === '') {
      toast('Tên dự án không được để trống.', 'error');
      return false;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const res = await api.updateProject(project.id, {
        name: current.name.trim(),
        spec: parsed.spec,
      });
      setSaved({
        json: JSON.stringify(current.spec),
        name: current.name,
        updatedAt: res.project.updatedAt,
      });
      setWarnings(res.warnings);
      clearDraft(key);
      toast('Đã lưu dự án.');
      return true;
    } catch (e) {
      const issuesFromServer =
        e instanceof ApiRequestError ? issuesFromApi(e.details, current.spec) : [];
      setSaveError({
        message: friendlyError(e, { origin: window.location.origin, baseUrl: api.baseUrl }),
        issues: issuesFromServer,
      });
      return false;
    } finally {
      setSaving(false);
    }
  }, [api, project.id, key, toast]);

  // ---- keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void save();
      } else if (mod && !isTyping(e.target) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        dispatch({ type: e.shiftKey ? 'redo' : 'undo' });
      } else if (mod && !isTyping(e.target) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        dispatch({ type: 'redo' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [save]);

  // ---- unsaved changes guard
  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onUnload);
    const off = setNavigationBlocker(() =>
      window.confirm(
        'Có thay đổi chưa lưu. Rời trang sẽ không mất ngay (có bản nháp trên máy này), nhưng chưa lên máy chủ. Vẫn rời đi?',
      ),
    );
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      off();
    };
  }, [dirty]);

  // ---- local draft (autosave)
  const debouncedDoc = useDebounced(doc.present, 800);
  useEffect(() => {
    const isDirty =
      JSON.stringify(debouncedDoc.spec) !== saved.json || debouncedDoc.name !== saved.name;
    if (isDirty)
      saveDraft(key, {
        name: debouncedDoc.name,
        spec: debouncedDoc.spec,
        baseUpdatedAt: saved.updatedAt,
        savedAt: Date.now(),
      });
  }, [debouncedDoc, saved, key]);

  // ---- signed preview urls last one hour: refresh them
  useEffect(() => {
    const id = setInterval(() => {
      api
        .getProject(project.id)
        .then((r) => setUploaded(r.assets))
        .catch(() => undefined);
    }, 40 * 60_000);
    return () => clearInterval(id);
  }, [api, project.id]);

  // ---- actions that need the API
  const onUploaded = useCallback((asset: AssetView) => {
    setUploaded((cur) => [...cur.filter((a) => a.id !== asset.id), asset]);
    const alt = (asset.name ?? asset.id).replace(/\.[^.]+$/, '');
    dispatch({
      type: 'edit',
      patch: {
        spec: addAsset(docRef.current.spec, {
          id: asset.id,
          kind: asset.kind,
          url: asset.specUrl,
          alt,
        }),
      },
    });
  }, []);

  const resolveRoutes = useCallback(
    async (sceneId: string, force: boolean): Promise<string> => {
      const parsed = checkSpec(docRef.current.spec);
      if (!parsed.ok)
        throw new Error(
          'Sửa các lỗi của video trước khi lấy đường đi (xem danh sách lỗi phía trên bản xem trước).',
        );
      try {
        const res = await api.resolveRoutes(parsed.spec, { force, sceneId });
        const scene = res.spec.scenes.find((s) => s.id === sceneId);
        if (scene?.type === 'connectivity') {
          dispatch({
            type: 'edit',
            patch: {
              spec: updateScene(docRef.current.spec, sceneId, { destinations: scene.destinations }),
            },
          });
        }
        const failed = res.warnings.map((w) => w.destination).join(', ');
        return (
          `Đã lấy ${res.resolved} đường đi` +
          (res.skipped > 0 ? `, giữ ${res.skipped} đường đã có` : '') +
          (res.warnings.length > 0
            ? `. Chưa lấy được: ${failed} (sẽ vẽ cung cong, thử đổi vị trí gần đường hơn)`
            : '.')
        );
      } catch (e) {
        throw new Error(
          friendlyError(e, { origin: window.location.origin, baseUrl: api.baseUrl }),
          { cause: e },
        );
      }
    },
    [api],
  );

  const sceneIssues = useMemo(
    () => issues.filter((i) => i.sceneId === selectedId),
    [issues, selectedId],
  );
  const shownIssues = showAllIssues ? issues : issues.slice(0, 4);

  return (
    <div className="editor">
      <div className="editor-bar">
        <a className="btn ghost sm" href={hrefTo('/projects')} aria-label="Về danh sách dự án">
          Dự án
        </a>
        <input
          className="name input"
          aria-label="Tên dự án"
          value={name}
          maxLength={200}
          onChange={(e) => dispatch({ type: 'edit', patch: { name: e.target.value }, key: 'name' })}
        />
        <span className={`chip ${dirty ? 'warn' : 'ok'}`} role="status">
          {saving
            ? 'Đang lưu...'
            : dirty
              ? 'Chưa lưu'
              : `Đã lưu ${formatRelative(saved.updatedAt)}`}
        </span>
        <span className={`chip ${valid ? 'ok' : 'bad'}`}>
          {valid ? 'Hợp lệ' : `${issues.length} lỗi`}
        </span>
        <span className="chip" title="Tổng thời lượng sau khi trừ phần chuyển cảnh chồng nhau">
          <Icon name="clock" size={13} /> {formatDuration(totalSeconds(spec))}
        </span>
        <span className="spacer" />
        <Button
          size="sm"
          variant="ghost"
          icon="undo"
          aria-label="Hoàn tác (Ctrl+Z)"
          title="Hoàn tác (Ctrl+Z)"
          disabled={doc.past.length === 0}
          onClick={() => dispatch({ type: 'undo' })}
        />
        <Button
          size="sm"
          variant="ghost"
          icon="redo"
          aria-label="Làm lại (Ctrl+Y)"
          title="Làm lại (Ctrl+Y)"
          disabled={doc.future.length === 0}
          onClick={() => dispatch({ type: 'redo' })}
        />
        <Button
          icon="save"
          loading={saving}
          disabled={!dirty || !valid}
          title={valid ? 'Lưu (Ctrl+S)' : 'Sửa lỗi trước khi lưu'}
          onClick={() => void save()}
        >
          Lưu
        </Button>
        <Button variant="accent" icon="film" onClick={() => setTab('render')}>
          Render
        </Button>
      </div>

      <aside className="pane pane-list" aria-label="Danh sách cảnh">
        <SceneList
          spec={spec}
          selectedId={selectedId}
          invalidIds={invalidIds}
          onSelect={select}
          onMove={(from, to) => edit(moveScene(spec, from, to))}
          onAdd={(type: SceneType, after) => {
            const r = addScene(spec, type, after);
            edit(r.spec);
            setSelectedId(r.id);
            setTab('scene');
          }}
          onDuplicate={(id) => {
            const r = duplicateScene(spec, id);
            if (r) {
              edit(r.spec);
              setSelectedId(r.id);
            }
          }}
          onDelete={(id) => edit(deleteScene(spec, id))}
        />
      </aside>

      <section className="pane pane-stage" aria-label="Xem trước">
        {notices.length > 0 ? (
          <Banner
            kind="info"
            title="Dự án đã tạo. Việc cần làm tiếp:"
            onClose={() => {
              setNotices([]);
              try {
                sessionStorage.removeItem(NOTICE_KEY(project.id));
              } catch {
                /* ignore */
              }
            }}
          >
            <ul>
              {notices.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          </Banner>
        ) : null}
        {draftOffer ? (
          <Banner
            kind="warn"
            title="Có bản nháp chưa lưu trên máy này"
            actions={
              <>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    dispatch({
                      type: 'edit',
                      patch: { spec: draftOffer.spec as VideoSpec, name: draftOffer.name },
                    });
                    setDraftOffer(null);
                  }}
                >
                  Khôi phục bản nháp
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    clearDraft(key);
                    setDraftOffer(null);
                  }}
                >
                  Bỏ bản nháp
                </Button>
              </>
            }
          >
            Lưu lúc {new Date(draftOffer.savedAt).toLocaleString('vi-VN')}
            {draftOffer.baseUpdatedAt < project.updatedAt
              ? '. Bản trên máy chủ mới hơn bản nháp này, khôi phục sẽ ghi đè phần mới.'
              : '.'}
          </Banner>
        ) : null}
        {!valid ? (
          <IssueBlock
            issues={shownIssues}
            total={issues.length}
            expanded={showAllIssues}
            onToggle={() => setShowAllIssues((v) => !v)}
            onPick={(i) => i.sceneId && select(i.sceneId)}
            onProject={() => setTab('project')}
          />
        ) : null}
        {saveError ? (
          <Banner kind="error" title="Chưa lưu được" onClose={() => setSaveError(null)}>
            {saveError.message}
            <IssueList issues={saveError.issues} />
          </Banner>
        ) : null}
        {warnings.length > 0 ? (
          <Banner kind="warn" title="Lưu xong, nhưng cần xem lại" onClose={() => setWarnings([])}>
            <ul>
              {warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </Banner>
        ) : null}

        <div className="stage-frame" style={{ ['--aspect' as string]: dims }}>
          <Suspense
            fallback={
              <div className="player-fallback">
                <span className="spinner" /> Đang tải trình xem trước...
              </div>
            }
          >
            <PreviewPlayer spec={previewSpec} onFrame={onFrame} handleRef={handle} />
          </Suspense>
        </div>
        <RouteStrip
          spec={previewSpec}
          selectedId={selectedId}
          invalidIds={invalidIds}
          frameSink={frameSink}
          onSelect={select}
        />
        <p className="stage-note">
          Xem trước chạy ngay trên trình duyệt (chất lượng 720p, không có giọng đọc). Bản đồ cần
          Internet.
          {!valid ? ' Đang hiện bản hợp lệ gần nhất vì video còn lỗi.' : ''}
        </p>
        {warningsList.length > 0 ? (
          <Banner kind="warn" title="Gợi ý">
            <ul>
              {warningsList.slice(0, 5).map((w, i) => (
                <li key={i}>{w.message}</li>
              ))}
            </ul>
          </Banner>
        ) : null}
      </section>

      <aside className="pane pane-panel" aria-label="Chỉnh sửa">
        <div className="tabs" role="tablist" aria-label="Khu vực chỉnh sửa">
          {(
            [
              ['scene', 'Cảnh'],
              ['project', projectIssues.length > 0 ? `Dự án (${projectIssues.length})` : 'Dự án'],
              ['assets', 'Tài nguyên'],
              ['render', 'Render'],
            ] as const
          ).map(([id, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>
        <div className="panel-body" role="tabpanel">
          {tab === 'scene' ? (
            selected ? (
              <SceneForm
                key={selected.id}
                spec={spec}
                scene={selected}
                index={selectedIndex}
                issues={sceneIssues}
                uploaded={uploaded}
                onPatch={(patch, k) => patchScene(selected.id, patch, k)}
                onReplace={(scene: Scene) => {
                  edit(replaceScene(spec, selected.id, scene));
                  setSelectedId(scene.id);
                }}
                onOpenAssets={() => setTab('assets')}
                onResolveRoutes={resolveRoutes}
              />
            ) : (
              <p className="muted">Chọn một cảnh ở danh sách bên trái.</p>
            )
          ) : null}
          {tab === 'project' ? (
            <>
              {projectIssues.length > 0 ? (
                <div style={{ marginBottom: 14 }}>
                  <IssueList issues={projectIssues} title="Phần dự án cần sửa" />
                </div>
              ) : null}
              <ProjectPanel
                spec={spec}
                uploaded={uploaded}
                onChange={edit}
                onOpenAssets={() => setTab('assets')}
              />
            </>
          ) : null}
          {tab === 'assets' ? (
            <AssetsPanel
              api={api}
              projectId={project.id}
              spec={spec}
              uploaded={uploaded}
              selectedScene={selected}
              onUploaded={onUploaded}
              onUseAsLogo={(id) => edit(updateBrand(spec, { logoAssetId: id }))}
              onUseAsMusic={(id) => edit(updateAudio(spec, { musicAssetId: id }))}
              onAddToScene={(sceneId, assetId) => {
                const scene = spec.scenes.find((s) => s.id === sceneId);
                if (scene?.type === 'photo_kenburns') {
                  edit(updateScene(spec, sceneId, { assetIds: [...scene.assetIds, assetId] }));
                } else if (scene?.type === 'floorplan_reveal') {
                  edit(updateScene(spec, sceneId, { assetId }));
                }
                toast('Đã thêm vào cảnh.');
              }}
            />
          ) : null}
          {tab === 'render' ? (
            <RenderPanel
              api={api}
              projectId={project.id}
              spec={spec}
              health={health}
              valid={valid}
              dirty={dirty}
              ensureSaved={save}
            />
          ) : null}
        </div>
      </aside>
    </div>
  );
}

function IssueBlock({
  issues,
  total,
  expanded,
  onToggle,
  onPick,
  onProject,
}: {
  issues: SpecIssue[];
  total: number;
  expanded: boolean;
  onToggle: () => void;
  onPick: (i: SpecIssue) => void;
  onProject: () => void;
}) {
  return (
    <Banner kind="error" title={`Video còn ${total} chỗ cần sửa, chưa thể lưu hoặc render`}>
      <ul className="issue-list">
        {issues.map((i, k) => (
          <li key={`${i.path}-${k}`}>
            <button type="button" onClick={() => (i.sceneId ? onPick(i) : onProject())}>
              <span className="where">{i.where}</span>
              <span style={{ display: 'block' }}>{i.message}</span>
            </button>
          </li>
        ))}
      </ul>
      {total > 4 ? (
        <Button size="sm" variant="ghost" onClick={onToggle}>
          {expanded ? 'Thu gọn' : `Xem tất cả ${total} lỗi`}
        </Button>
      ) : null}
    </Banner>
  );
}
