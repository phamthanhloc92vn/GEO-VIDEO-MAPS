import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import type { LngLat } from '@geovideo/scene-spec';
import { LngLatField } from '../components/LngLatField.js';
import { Banner, Button, TextField } from '../components/ui.js';
import { ApiRequestError, friendlyError } from '../lib/api.js';
import { formatLngLat } from '../lib/form-helpers.js';
import { navigate } from '../lib/router.js';
import { buildFromTemplate } from '../lib/templates.js';
import { importSpecText, issuesFromApi } from '../lib/spec-validate.js';
import type { SpecIssue } from '../lib/spec-validate.js';
import { useAuth } from '../state/auth.js';

export const NOTICE_KEY = (projectId: string) => `geovideo.notices.${projectId}`;

export function IssueList({ issues, title }: { issues: SpecIssue[]; title?: string }) {
  if (issues.length === 0) return null;
  return (
    <Banner kind="error" title={title ?? `${issues.length} chỗ cần sửa`}>
      <ul className="issue-list" aria-label="Danh sách lỗi">
        {issues.map((i, k) => (
          <li key={`${i.path}-${k}`}>
            <div className="where">{i.where}</div>
            <div>{i.message}</div>
            <div className="path mono">{i.path}</div>
          </li>
        ))}
      </ul>
    </Banner>
  );
}

function FromTemplate() {
  const { api } = useAuth();
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [priceText, setPriceText] = useState('');
  const [hotline, setHotline] = useState('');
  const [developer, setDeveloper] = useState('');
  const [location, setLocation] = useState<LngLat | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issues, setIssues] = useState<SpecIssue[]>([]);

  const ready = name.trim() !== '' && address.trim() !== '';

  async function create() {
    if (!api || !ready) return;
    setBusy(true);
    setError(null);
    setIssues([]);
    const input = {
      name: name.trim(),
      address: address.trim(),
      ...(priceText.trim() ? { priceText: priceText.trim() } : {}),
      ...(hotline.trim() ? { hotline: hotline.trim() } : {}),
      ...(developer.trim() ? { developer: developer.trim() } : {}),
      ...(location ? { location } : {}),
    };
    const { spec, notices } = buildFromTemplate(input);
    try {
      const { project } = await api.createProject({ name: input.name, spec });
      try {
        sessionStorage.setItem(NOTICE_KEY(project.id), JSON.stringify(notices));
      } catch {
        /* notices are a convenience */
      }
      navigate(`/p/${encodeURIComponent(project.id)}`);
    } catch (e) {
      setError(friendlyError(e, { origin: window.location.origin, baseUrl: api.baseUrl }));
      if (e instanceof ApiRequestError) setIssues(issuesFromApi(e.details, spec));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid2" style={{ alignItems: 'start', gap: 20 }}>
      <div className="stack">
        <TextField
          label="Tên dự án *"
          value={name}
          onChange={setName}
          placeholder="Ví dụ: Sakura Riverside"
          maxLength={120}
        />
        <TextField
          label="Địa chỉ *"
          value={address}
          onChange={setAddress}
          placeholder="Số nhà, đường, phường, quận, tỉnh/thành"
          hint="Dùng để đặt tên vị trí trong video và lời đọc."
          multiline
          rows={2}
        />
        <LngLatFieldOrNote
          location={location}
          setLocation={setLocation}
          address={address}
          setAddress={setAddress}
        />
      </div>
      <div className="stack">
        <TextField
          label="Giá bán"
          value={priceText}
          onChange={setPriceText}
          placeholder="Từ 2,8 tỷ đồng/căn"
          hint="Để trống nếu chưa công bố giá: scene cuối sẽ không hiện giá."
        />
        <TextField
          label="Hotline"
          value={hotline}
          onChange={setHotline}
          placeholder="0900 123 456"
        />
        <TextField
          label="Chủ đầu tư"
          value={developer}
          onChange={setDeveloper}
          placeholder="Tên công ty (không bắt buộc)"
        />
        <div className="banner info">
          <div className="body">
            Video mẫu có 8 scene: địa cầu, vị trí, kết nối, tiện ích, ảnh, mặt bằng, tiến độ, giá và
            liên hệ. Bạn sẽ chỉnh từng scene ở bước sau.
          </div>
        </div>
        {error ? <Banner kind="error">{error}</Banner> : null}
        <IssueList issues={issues} />
        <div className="row">
          <Button variant="primary" loading={busy} disabled={!ready} onClick={() => void create()}>
            Tạo dự án
          </Button>
          <Button variant="ghost" onClick={() => navigate('/projects')}>
            Huỷ
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Location chooser: searching the address is the common path, the map picker is the precise one. */
function LngLatFieldOrNote({
  location,
  setLocation,
  address,
  setAddress,
}: {
  location: LngLat | null;
  setLocation: (p: LngLat | null) => void;
  address: string;
  setAddress: (a: string) => void;
}) {
  return (
    <div className="stack" style={{ gap: 8 }}>
      <LngLatField
        label="Vị trí trên bản đồ"
        value={location ?? [106.7655, 10.8467]}
        hint={
          location
            ? `Đã chọn ${formatLngLat(location)}.`
            : 'Chưa chọn: video dùng vị trí mẫu ở Thủ Đức. Bấm "Chọn trên bản đồ" để tìm địa chỉ thật.'
        }
        onChange={(p, place) => {
          setLocation(p);
          if (place && address.trim() === '') setAddress(place.displayName);
        }}
      />
      {location ? (
        <div>
          <Button size="sm" variant="ghost" onClick={() => setLocation(null)}>
            Bỏ chọn, dùng vị trí mẫu
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function ImportJson() {
  const { api } = useAuth();
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [serverIssues, setServerIssues] = useState<SpecIssue[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  const result = useMemo(() => (text.trim() === '' ? null : importSpecText(text)), [text]);
  useEffect(() => {
    if (!nameTouched && result?.spec) setName(result.spec.meta.title);
  }, [result, nameTouched]);

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 1024 * 1024) {
      setError('File lớn hơn 1 MB, vượt giới hạn của máy chủ.');
      return;
    }
    setError(null);
    setText(await file.text());
  }

  async function create() {
    if (!api || !result?.spec) return;
    setBusy(true);
    setError(null);
    setServerIssues([]);
    try {
      const { project } = await api.createProject({
        name: name.trim() || result.spec.meta.title,
        spec: result.spec,
      });
      navigate(`/p/${encodeURIComponent(project.id)}`);
    } catch (e) {
      setError(friendlyError(e, { origin: window.location.origin, baseUrl: api.baseUrl }));
      if (e instanceof ApiRequestError) setServerIssues(issuesFromApi(e.details, result.spec));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <p className="muted">
        Dán nội dung VideoSpec (file .json do Claude tạo qua MCP server hoặc xuất từ trình soạn
        thảo). Hệ thống kiểm tra từng chỗ trước khi tạo dự án.
      </p>
      <div className="row">
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => void onFile(e)}
        />
        <Button icon="upload" onClick={() => fileRef.current?.click()}>
          Chọn file .json
        </Button>
        {text ? (
          <Button variant="ghost" onClick={() => setText('')}>
            Xoá nội dung
          </Button>
        ) : null}
      </div>
      <TextField
        label="Nội dung JSON"
        value={text}
        onChange={setText}
        multiline
        rows={12}
        placeholder='{ "version": "1", "meta": { … }, … }'
      />
      {result?.parseError ? <Banner kind="error">{result.parseError}</Banner> : null}
      {result && !result.parseError && !result.ok ? (
        <IssueList
          issues={result.issues}
          title={`${result.issues.length} chỗ cần sửa trước khi nhập`}
        />
      ) : null}
      {result?.ok ? (
        <Banner kind="success" title="VideoSpec hợp lệ">
          {result.spec?.scenes.length} scene · {result.spec?.meta.aspectRatio}
          {result.warnings.length > 0 ? (
            <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
              {result.warnings.map((w, i) => (
                <li key={i}>{w.message}</li>
              ))}
            </ul>
          ) : null}
        </Banner>
      ) : null}
      {result?.ok ? (
        <TextField
          label="Tên dự án"
          value={name}
          onChange={(v) => {
            setNameTouched(true);
            setName(v);
          }}
        />
      ) : null}
      {error ? <Banner kind="error">{error}</Banner> : null}
      <IssueList issues={serverIssues} title="Máy chủ từ chối spec này" />
      <div className="row">
        <Button
          variant="primary"
          disabled={!result?.ok || name.trim() === ''}
          loading={busy}
          onClick={() => void create()}
        >
          Tạo dự án từ JSON
        </Button>
        <Button variant="ghost" onClick={() => navigate('/projects')}>
          Huỷ
        </Button>
      </div>
    </div>
  );
}

export function NewProjectScreen() {
  const [tab, setTab] = useState<'template' | 'import'>('template');
  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <h1>Tạo dự án mới</h1>
          <p className="muted">Bắt đầu từ video mẫu hoặc nhập VideoSpec có sẵn.</p>
        </div>
      </div>
      <div className="card">
        <div className="tabs" role="tablist" style={{ padding: '0 8px' }}>
          <button role="tab" aria-selected={tab === 'template'} onClick={() => setTab('template')}>
            Từ video mẫu
          </button>
          <button role="tab" aria-selected={tab === 'import'} onClick={() => setTab('import')}>
            Nhập VideoSpec JSON
          </button>
        </div>
        <div className="card pad" style={{ border: 0 }} role="tabpanel">
          {tab === 'template' ? <FromTemplate /> : <ImportJson />}
        </div>
      </div>
    </div>
  );
}
