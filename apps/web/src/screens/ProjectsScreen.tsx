import { useCallback, useEffect, useMemo, useState } from 'react';
import { Banner, Button, Empty, Spinner } from '../components/ui.js';
import { friendlyError } from '../lib/api.js';
import type { ProjectSummary, RenderState } from '../lib/api.js';
import { formatRelative } from '../lib/format.js';
import { hrefTo, navigate } from '../lib/router.js';
import { useAuth } from '../state/auth.js';

const STATE_TEXT: Record<RenderState, { text: string; tone: string }> = {
  queued: { text: 'Đang chờ render', tone: 'live' },
  voiceover: { text: 'Đang tạo giọng đọc', tone: 'live' },
  rendering: { text: 'Đang render', tone: 'live' },
  done: { text: 'Đã có video', tone: 'ok' },
  failed: { text: 'Render lỗi', tone: 'bad' },
  cancelled: { text: 'Đã huỷ', tone: 'warn' },
};

export function RenderStateChip({ state, progress }: { state: RenderState; progress?: number }) {
  const s = STATE_TEXT[state];
  const pct =
    progress !== undefined && ['rendering', 'voiceover'].includes(state)
      ? ` ${Math.round(progress * 100)}%`
      : '';
  return <span className={`chip ${s.tone}`}>{s.text + pct}</span>;
}

export function ProjectsScreen() {
  const { api } = useAuth();
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');

  const load = useCallback(async () => {
    if (!api) return;
    setError(null);
    try {
      setProjects(await api.listProjects());
    } catch (e) {
      setProjects(null);
      setError(friendlyError(e, { origin: window.location.origin, baseUrl: api.baseUrl }));
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (projects ?? []).filter(
      (p) => q === '' || p.name.toLowerCase().includes(q) || p.id.includes(q),
    );
  }, [projects, filter]);

  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <h1>Dự án</h1>
          <p className="muted">
            Mỗi dự án là một video bản đồ. Mở để chỉnh sửa, xem trước và xuất MP4.
          </p>
        </div>
        <Button variant="accent" icon="plus" onClick={() => navigate('/new')}>
          Tạo dự án
        </Button>
      </div>

      {error ? (
        <Banner
          kind="error"
          title="Không tải được danh sách dự án"
          actions={
            <Button size="sm" onClick={() => void load()}>
              Thử lại
            </Button>
          }
        >
          {error}
        </Banner>
      ) : null}

      {!error && projects === null ? (
        <div className="card pad">
          <Spinner label="Đang tải danh sách dự án..." />
        </div>
      ) : null}

      {projects && projects.length === 0 ? (
        <div className="card">
          <Empty
            title="Chưa có dự án nào"
            action={
              <Button variant="primary" icon="plus" onClick={() => navigate('/new')}>
                Tạo video đầu tiên
              </Button>
            }
          >
            Bắt đầu từ video mẫu (điền tên, địa chỉ, giá, hotline) hoặc nhập file VideoSpec JSON do
            Claude tạo.
          </Empty>
        </div>
      ) : null}

      {projects && projects.length > 0 ? (
        <>
          <div className="row" style={{ marginBottom: 10 }}>
            <input
              className="input"
              style={{ maxWidth: 320 }}
              placeholder="Lọc theo tên dự án"
              aria-label="Lọc dự án"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            <span className="muted small">{shown.length} dự án</span>
            <span className="spacer" />
            <Button size="sm" variant="ghost" onClick={() => void load()}>
              Làm mới
            </Button>
          </div>
          <div className="card" role="table" aria-label="Danh sách dự án">
            <div className="project-row head" role="row">
              <span role="columnheader">Tên dự án</span>
              <span role="columnheader" className="hide-sm">
                Cập nhật
              </span>
              <span role="columnheader">Lần render gần nhất</span>
              <span />
            </div>
            {shown.map((p) => (
              <div className="project-row" role="row" key={p.id}>
                <a className="name" role="cell" href={hrefTo(`/p/${encodeURIComponent(p.id)}`)}>
                  {p.name}
                </a>
                <span
                  className="muted hide-sm"
                  role="cell"
                  title={new Date(p.updatedAt).toLocaleString('vi-VN')}
                >
                  {formatRelative(p.updatedAt)}
                </span>
                <span role="cell">
                  {p.lastRender ? (
                    <RenderStateChip state={p.lastRender.state} progress={p.lastRender.progress} />
                  ) : (
                    <span className="muted">Chưa render</span>
                  )}
                </span>
                <span role="cell">
                  <Button size="sm" onClick={() => navigate(`/p/${encodeURIComponent(p.id)}`)}>
                    Mở
                  </Button>
                </span>
              </div>
            ))}
            {shown.length === 0 ? (
              <div className="empty">Không có dự án nào khớp "{filter}".</div>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
