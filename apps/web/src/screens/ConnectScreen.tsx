import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { Banner, Button, Field } from '../components/ui.js';
import { Icon } from '../components/icons.js';
import { ApiClient, friendlyError } from '../lib/api.js';
import type { Health } from '../lib/api.js';
import { defaultApiBase, normalizeBaseUrl } from '../lib/credentials.js';
import { navigate } from '../lib/router.js';
import { useAuth } from '../state/auth.js';

type StepState = 'wait' | 'run' | 'ok' | 'bad';
interface Step {
  label: string;
  state: StepState;
  detail?: string;
}

/** Deterministic contour lines (a stylised terrain map) for the left panel. */
function contourPaths(): string[] {
  const out: string[] = [];
  const cx = 380;
  const cy = 330;
  for (let ring = 1; ring <= 11; ring++) {
    const pts: string[] = [];
    const steps = 72;
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const wobble =
        1 +
        0.16 * Math.sin(a * 3 + ring * 0.5) +
        0.09 * Math.sin(a * 5 - ring * 0.8) +
        0.05 * Math.cos(a * 2 + ring);
      const r = ring * 34 * wobble;
      const x = cx + Math.cos(a) * r * 1.25;
      const y = cy + Math.sin(a) * r * 0.9;
      pts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`);
    }
    out.push(`${pts.join('')}Z`);
  }
  return out;
}

export function ConnectScreen() {
  const { creds, api, health, connect, logout } = useAuth();
  const [baseUrl, setBaseUrl] = useState(creds?.baseUrl ?? defaultApiBase());
  const [apiKey, setApiKey] = useState('');
  const [remember, setRemember] = useState(creds?.remember ?? false);
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [steps, setSteps] = useState<Step[]>([]);
  const [error, setError] = useState<string | null>(null);
  const contours = useMemo(contourPaths, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const url = normalizeBaseUrl(baseUrl);
    if (!url) {
      setError('Địa chỉ API chưa hợp lệ. Ví dụ: https://geo-video-maps.ten-ban.workers.dev');
      return;
    }
    if (apiKey.trim().length < 8) {
      setError('Nhập khoá API (do quản trị viên cấp).');
      return;
    }
    const client = new ApiClient({ baseUrl: url, apiKey: apiKey.trim() });
    const ctx = { origin: window.location.origin, baseUrl: url };
    setBusy(true);
    const update = (i: number, patch: Partial<Step>) =>
      setSteps((cur) => cur.map((s, j) => (j === i ? { ...s, ...patch } : s)));
    setSteps([
      { label: 'Máy chủ API trả lời', state: 'run' },
      { label: 'Khoá API được chấp nhận', state: 'wait' },
    ]);
    let h: Health;
    try {
      h = await client.health({ auth: false });
      update(0, { state: 'ok', detail: h.service ?? 'API' });
    } catch (err) {
      update(0, { state: 'bad' });
      setError(friendlyError(err, ctx));
      setBusy(false);
      return;
    }
    update(1, { state: 'run' });
    try {
      await client.listProjects();
      const full = await client.health().catch(() => h);
      update(1, {
        state: 'ok',
        detail:
          full.renderBackends !== undefined
            ? `Render: ${full.renderBackends.join(', ') || 'chưa có'} · Giọng đọc: ${full.tts ? 'có' : 'chưa cấu hình'}`
            : undefined,
      });
      connect({ baseUrl: url, apiKey: apiKey.trim(), remember });
      setApiKey('');
      navigate('/projects');
    } catch (err) {
      update(1, { state: 'bad' });
      setError(friendlyError(err, ctx));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="connect">
      <section className="connect-art" aria-hidden={false}>
        <svg
          className="contours"
          viewBox="0 0 760 700"
          preserveAspectRatio="xMidYMid slice"
          aria-hidden="true"
        >
          <g fill="none" stroke="#8fb0d2" strokeOpacity="0.22" strokeWidth="1.2">
            {contours.map((d, i) => (
              <path key={i} d={d} />
            ))}
          </g>
          <path
            className="route"
            pathLength={1}
            d="M70 560 C 180 470, 150 360, 290 330 S 470 330, 520 220 S 600 130, 650 110"
            fill="none"
            stroke="#F2A93B"
            strokeWidth="5"
            strokeLinecap="round"
          />
          <circle cx="70" cy="560" r="9" fill="#fff" stroke="#F2A93B" strokeWidth="4" />
          <g className="pin" transform="translate(650 104)">
            <path d="M0 0c-14-18-22-27-22-40a22 22 0 0 1 44 0c0 13-8 22-22 40z" fill="#F2A93B" />
            <circle cy="-40" r="8" fill="#0B3D6B" />
          </g>
        </svg>
        <h1>Từ quả địa cầu đến cửa nhà khách hàng</h1>
        <p>
          Chọn mẫu, điền thông tin dự án, xem trước ngay trên trình duyệt rồi xuất video MP4 có bản
          đồ, tuyến đường và giọng đọc tiếng Việt.
        </p>
      </section>

      <section className="connect-form">
        <form className="inner stack" onSubmit={submit} style={{ gap: 16 }}>
          <div>
            <h2>Kết nối tới máy chủ</h2>
            <p className="muted" style={{ marginTop: 4 }}>
              Nhập địa chỉ API và khoá do quản trị viên cấp.
            </p>
          </div>

          {api ? (
            <Banner
              kind="success"
              title="Đang kết nối"
              actions={
                <>
                  <Button size="sm" variant="primary" onClick={() => navigate('/projects')}>
                    Vào danh sách dự án
                  </Button>
                  <Button size="sm" onClick={logout}>
                    Đăng xuất
                  </Button>
                </>
              }
            >
              {creds?.baseUrl}
              {health?.renderBackends
                ? ` · render: ${health.renderBackends.join(', ') || 'chưa có'}`
                : ''}
              {health && health.tts === false ? ' · chưa có giọng đọc' : ''}
            </Banner>
          ) : null}

          <Field label="Địa chỉ API" htmlFor="api-base">
            <input
              id="api-base"
              className="input"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://…workers.dev"
              autoComplete="url"
              inputMode="url"
              spellCheck={false}
            />
          </Field>
          <Field
            label="Khoá API"
            htmlFor="api-key"
            hint="Khoá chỉ nằm trong bộ nhớ trình duyệt của tab này và không bao giờ được ghi vào nhật ký."
          >
            <div className="input-group">
              <input
                id="api-key"
                className="input"
                type={showKey ? 'text' : 'password'}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder={api ? 'Nhập lại để đổi khoá' : ''}
              />
              <Button
                variant="ghost"
                icon="eye"
                aria-label={showKey ? 'Ẩn khoá' : 'Hiện khoá'}
                onClick={() => setShowKey((v) => !v)}
              />
            </div>
          </Field>
          <label className="check">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
            />
            <span>
              <strong>Nhớ trên máy này</strong>
              <span className="muted small" style={{ display: 'block' }}>
                Giữ khoá ngay cả khi đóng trình duyệt. Chỉ bật trên máy cá nhân; máy dùng chung nên
                để tắt.
              </span>
            </span>
          </label>

          {error ? <Banner kind="error">{error}</Banner> : null}

          {steps.length > 0 ? (
            <ul className="checklist" aria-label="Kết quả kiểm tra">
              {steps.map((s) => (
                <li key={s.label}>
                  <span className="mark">
                    {s.state === 'run' ? (
                      <span className="spinner" />
                    ) : s.state === 'ok' ? (
                      <Icon name="check" size={18} />
                    ) : s.state === 'bad' ? (
                      <Icon name="x" size={18} />
                    ) : null}
                  </span>
                  <span
                    style={{
                      color:
                        s.state === 'bad'
                          ? 'var(--danger)'
                          : s.state === 'ok'
                            ? 'var(--ok)'
                            : undefined,
                    }}
                  >
                    {s.label}
                    {s.detail ? <span className="muted"> ({s.detail})</span> : null}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}

          <Button variant="primary" block loading={busy} onClick={() => undefined} type="submit">
            Kết nối
          </Button>
          <p className="muted small">
            Trình duyệt này sẽ gọi trực tiếp tới API nên địa chỉ trang hiện tại (
            {window.location.origin}) phải nằm trong danh sách CORS của API.
          </p>
        </form>
      </section>
    </div>
  );
}
