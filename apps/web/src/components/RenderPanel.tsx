import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { VideoSpec } from '@geovideo/scene-spec';
import { friendlyError } from '../lib/api.js';
import type { ApiClient, CreateRenderOptions, Health, Quality, RenderView } from '../lib/api.js';
import { downloadUrl, fileSafeName } from '../lib/download.js';
import { formatBytes, formatDateTime, formatDuration, formatRelative } from '../lib/format.js';
import { isTerminalState, pollRender } from '../lib/poll.js';
import { FPTAI_VOICES, PIPER_VOICES, PROVIDER_LABEL } from '../lib/voices.js';
import { Icon } from './icons.js';
import {
  Banner,
  Button,
  Empty,
  NumberField,
  SelectField,
  Spinner,
  Switch,
  useToast,
} from './ui.js';

export interface RenderPanelProps {
  api: ApiClient;
  projectId: string;
  spec: VideoSpec;
  health: Health | null;
  /** The editor's spec passes the schema. */
  valid: boolean;
  /** There are unsaved changes (the server renders the SAVED spec). */
  dirty: boolean;
  /** Saves the project; resolves true when the server now holds the current spec. */
  ensureSaved: () => Promise<boolean>;
}

const STATE_LABEL: Record<RenderView['state'], string> = {
  queued: 'Đang chờ tới lượt',
  voiceover: 'Đang tạo giọng đọc',
  rendering: 'Đang dựng video',
  done: 'Hoàn thành',
  failed: 'Lỗi',
  cancelled: 'Đã huỷ',
};

const QUALITIES = [
  { value: 'preview720', label: 'Xem nhanh 720p (nhẹ, nhanh, rẻ)' },
  { value: 'full', label: 'Đầy đủ chất lượng (1080p)' },
] as const;

const hasNarration = (spec: VideoSpec) =>
  spec.scenes.some((s) => (s.narration ?? '').trim() !== '');

export function RenderPanel({
  api,
  projectId,
  spec,
  health,
  valid,
  dirty,
  ensureSaved,
}: RenderPanelProps) {
  const toast = useToast();
  const narrated = hasNarration(spec);
  const ttsMissing = health !== null && health.tts === false;
  const [quality, setQuality] = useState<Quality>('preview720');
  const [voiceover, setVoiceover] = useState(narrated && !ttsMissing);
  const [provider, setProvider] = useState<'piper' | 'fptai'>(
    spec.audio?.voice?.provider ?? 'piper',
  );
  const [voice, setVoice] = useState(spec.audio?.voice?.voice ?? PIPER_VOICES[0]?.id ?? '');
  const [speed, setSpeed] = useState(spec.audio?.voice?.speed ?? 0);
  const [renders, setRenders] = useState<RenderView[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    if (ttsMissing) setVoiceover(false);
  }, [ttsMissing]);

  const ctx = useMemo(
    () => ({ origin: window.location.origin, baseUrl: api.baseUrl }),
    [api.baseUrl],
  );

  const upsert = useCallback((r: RenderView) => {
    setRenders((cur) => {
      const list = cur ?? [];
      return list.some((x) => x.id === r.id)
        ? list.map((x) => (x.id === r.id ? r : x))
        : [r, ...list];
    });
  }, []);

  const startPolling = useCallback(
    (id: string) => {
      abort.current?.abort();
      const ac = new AbortController();
      abort.current = ac;
      setPollError(null);
      void pollRender({
        fetchRender: () => api.getRender(id, ac.signal),
        onUpdate: upsert,
        onError: (e) => setPollError(friendlyError(e, ctx)),
        signal: ac.signal,
      });
    },
    [api, ctx, upsert],
  );

  // history + resume polling of a render that is still running
  useEffect(() => {
    const ac = new AbortController();
    api
      .listRenders(projectId, ac.signal)
      .then((list) => {
        setRenders(list);
        const running = list.find((r) => !isTerminalState(r.state));
        const first = running ?? list[0];
        if (first) setActiveId(first.id);
        if (running) startPolling(running.id);
      })
      .catch((e: unknown) => {
        if (!ac.signal.aborted) {
          setRenders([]);
          setError(friendlyError(e, ctx));
        }
      });
    return () => {
      ac.abort();
      abort.current?.abort();
    };
  }, [api, projectId, startPolling, ctx]);

  async function start() {
    setError(null);
    setStarting(true);
    try {
      if (dirty && !(await ensureSaved())) return;
      const options: CreateRenderOptions = { quality, voiceover: voiceover && narrated };
      if (options.voiceover) {
        options.voiceProvider = provider;
        options.voice = voice;
        if (provider === 'fptai') options.voiceSpeed = Math.round(speed);
      }
      const { renderId } = await api.createRender(projectId, options);
      const render = await api.getRender(renderId);
      upsert(render);
      setActiveId(renderId);
      startPolling(renderId);
    } catch (e) {
      setError(friendlyError(e, ctx));
    } finally {
      setStarting(false);
    }
  }

  /** Opening an old render fetches it again: its signed download links expire after an hour. */
  function select(r: RenderView) {
    setActiveId(r.id);
    if (r.state === 'done')
      api
        .getRender(r.id)
        .then(upsert)
        .catch(() => undefined);
  }

  async function cancel(id: string) {
    try {
      upsert(await api.cancelRender(id));
      toast('Đã gửi yêu cầu huỷ. Việc huỷ có thể mất vài giây.');
    } catch (e) {
      toast(friendlyError(e, ctx), 'error');
    }
  }

  const active = renders?.find((r) => r.id === activeId) ?? null;
  const busy = renders?.some((r) => !isTerminalState(r.state)) ?? false;
  const voices = provider === 'fptai' ? FPTAI_VOICES : PIPER_VOICES;

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="section">
        <h3>Xuất video MP4</h3>
        <div className="stack">
          <SelectField
            label="Chất lượng"
            value={quality}
            options={QUALITIES}
            onChange={setQuality}
            hint="Nên xem nhanh 720p trước, hài lòng rồi mới dựng đầy đủ."
          />
          <Switch
            checked={voiceover && narrated}
            disabled={!narrated || ttsMissing}
            onChange={setVoiceover}
          >
            Có lời đọc tiếng Việt
          </Switch>
          {!narrated ? (
            <p className="muted small">Chưa cảnh nào có lời đọc nên video sẽ không có giọng.</p>
          ) : null}
          {ttsMissing ? (
            <Banner kind="warn">
              Máy chủ chưa cấu hình dịch vụ giọng đọc nên chưa thể tạo lời đọc. Video vẫn render
              được, không có giọng.
            </Banner>
          ) : null}
          {voiceover && narrated ? (
            <>
              <SelectField
                label="Nguồn giọng"
                value={provider}
                options={[
                  { value: 'piper', label: PROVIDER_LABEL.piper },
                  { value: 'fptai', label: PROVIDER_LABEL.fptai },
                ]}
                onChange={(p) => {
                  setProvider(p);
                  setVoice((p === 'fptai' ? FPTAI_VOICES : PIPER_VOICES)[0]?.id ?? '');
                }}
              />
              <SelectField
                label="Giọng"
                value={voice}
                options={voices.map((v) => ({ value: v.id, label: v.label }))}
                onChange={setVoice}
              />
              {provider === 'fptai' ? (
                <NumberField
                  label="Tốc độ đọc"
                  value={speed}
                  min={-3}
                  max={3}
                  decimals={0}
                  hint="-3 chậm nhất, 3 nhanh nhất."
                  onChange={(v) => v !== undefined && setSpeed(v)}
                />
              ) : null}
            </>
          ) : null}
          {!valid ? (
            <Banner kind="error">
              Video còn lỗi nên chưa thể render. Sửa các lỗi được đánh dấu đỏ rồi quay lại.
            </Banner>
          ) : null}
          {dirty && valid ? (
            <p className="muted small">
              Có thay đổi chưa lưu: hệ thống sẽ lưu dự án trước khi render.
            </p>
          ) : null}
          {error ? <Banner kind="error">{error}</Banner> : null}
          <Button
            variant="accent"
            icon="film"
            loading={starting}
            disabled={!valid || busy}
            onClick={() => void start()}
          >
            {busy ? 'Đang có video đang render...' : dirty ? 'Lưu và render' : 'Render video'}
          </Button>
        </div>
      </div>

      {renders === null ? <Spinner label="Đang tải lịch sử render..." /> : null}

      {active ? (
        <RenderCard
          render={active}
          spec={spec}
          pollError={pollError}
          onCancel={() => void cancel(active.id)}
          ctx={ctx}
        />
      ) : renders && renders.length === 0 ? (
        <Empty title="Chưa render lần nào">Bấm "Render video" để dựng bản MP4 đầu tiên.</Empty>
      ) : null}

      {renders && renders.length > 0 ? (
        <div className="section">
          <h3>Lịch sử render ({renders.length})</h3>
          <div>
            {renders.map((r) => (
              <button
                type="button"
                className="history-item"
                key={r.id}
                aria-current={r.id === activeId}
                onClick={() => select(r)}
              >
                <span>
                  <strong>{STATE_LABEL[r.state]}</strong> ·{' '}
                  {r.quality === 'full' ? '1080p' : '720p'}
                  {r.voiceover ? ' · có giọng' : ''}
                </span>
                <span className="muted small" title={formatDateTime(r.createdAt)}>
                  {formatRelative(r.createdAt)}
                </span>
                {r.state === 'rendering' || r.state === 'voiceover' ? (
                  <span className="small muted">{Math.round(r.progress * 100)}%</span>
                ) : null}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function RenderCard({
  render,
  spec,
  pollError,
  onCancel,
  ctx,
}: {
  render: RenderView;
  spec: VideoSpec;
  pollError: string | null;
  onCancel: () => void;
  ctx: { origin: string; baseUrl: string };
}) {
  const toast = useToast();
  const mp4 = render.outputs.mp4;
  const srt = render.outputs.srt;
  const base = fileSafeName(spec.meta.title);
  const running = !isTerminalState(render.state);

  async function save(url: string, name: string) {
    const how = await downloadUrl(url, name);
    if (how === 'opened')
      toast(
        'Không tải trực tiếp được, đã mở file ở tab mới. Dùng "Lưu video thành..." của trình duyệt.',
      );
  }

  return (
    <div className="render-card" aria-live="polite">
      <div className="row">
        <strong className="grow">{STATE_LABEL[render.state]}</strong>
        <span
          className={`chip ${render.state === 'done' ? 'ok' : render.state === 'failed' ? 'bad' : render.state === 'cancelled' ? 'warn' : 'live'}`}
        >
          {render.quality === 'full' ? '1080p' : '720p'}
        </span>
      </div>

      {running ? (
        <>
          <div
            className="progress amber"
            role="progressbar"
            aria-valuenow={Math.round(render.progress * 100)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Tiến độ render"
          >
            <span style={{ width: `${Math.max(3, render.progress * 100)}%` }} />
          </div>
          <div className="row small muted">
            <span className="grow">{render.stage ?? STATE_LABEL[render.state]}</span>
            <span>{Math.round(render.progress * 100)}%</span>
          </div>
          {pollError ? (
            <Banner kind="warn">
              {pollError} Hệ thống sẽ không tự cập nhật nữa: tải lại trang để xem tiếp.
            </Banner>
          ) : null}
          <div>
            <Button size="sm" variant="danger" disabled={render.cancelRequested} onClick={onCancel}>
              {render.cancelRequested ? 'Đang huỷ...' : 'Huỷ render'}
            </Button>
          </div>
        </>
      ) : null}

      {render.state === 'failed' ? (
        <Banner kind="error" title="Render không thành công">
          {render.error?.message ?? 'Không rõ nguyên nhân.'}
        </Banner>
      ) : null}
      {render.state === 'cancelled' ? (
        <Banner kind="warn">Lượt render này đã bị huỷ.</Banner>
      ) : null}

      {render.state === 'done' && mp4 ? (
        <>
          <video controls preload="metadata" src={mp4.url} aria-label="Video đã render" />
          <div className="row wrap">
            <Button
              variant="primary"
              icon="download"
              onClick={() => void save(mp4.url, `${base}.mp4`)}
            >
              Tải MP4 ({formatBytes(mp4.sizeBytes)})
            </Button>
            {srt ? (
              <Button icon="download" onClick={() => void save(srt.url, `${base}.srt`)}>
                Tải phụ đề SRT
              </Button>
            ) : null}
          </div>
          <p className="muted small">
            {render.info?.durationSec ? `${formatDuration(render.info.durationSec)}` : ''}
            {render.info?.width ? ` · ${render.info.width}×${render.info.height}` : ''}
            {
              ' · liên kết tải có hiệu lực khoảng 1 giờ, mở lại lượt render này để lấy liên kết mới.'
            }
          </p>
          {render.info?.changes && render.info.changes.length > 0 ? (
            <Banner kind="info" title="Một số cảnh được kéo dài để đọc kịp lời">
              <ul>
                {render.info.changes.map((c) => (
                  <li key={c.sceneId}>
                    Cảnh "{c.sceneId}": {c.fromSec} giây thành {c.toSec} giây
                  </li>
                ))}
              </ul>
              Lần sau, kéo dài các cảnh này hoặc rút gọn lời đọc để video đúng thời lượng bạn muốn.
            </Banner>
          ) : null}
          {render.info?.credits && render.info.credits.length > 0 ? (
            <p className="muted small">{render.info.credits.join(' · ')}</p>
          ) : null}
        </>
      ) : null}
      {render.state === 'done' && !mp4 ? (
        <Banner kind="warn">
          Render xong nhưng chưa lấy được liên kết video. Tải lại trang để thử lần nữa (
          {ctx.baseUrl}).
        </Banner>
      ) : null}
      <p className="muted small">
        <Icon name="clock" size={13} /> Bắt đầu {formatDateTime(render.createdAt)}
      </p>
    </div>
  );
}
