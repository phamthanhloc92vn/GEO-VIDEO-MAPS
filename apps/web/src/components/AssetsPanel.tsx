import { useRef, useState } from 'react';
import type { DragEvent } from 'react';
import type { Scene, VideoSpec } from '@geovideo/scene-spec';
import { ApiRequestError, friendlyError } from '../lib/api.js';
import type { ApiClient, AssetView } from '../lib/api.js';
import {
  ACCEPT_UPLOAD,
  assetDisplayUrl,
  checkUploadFile,
  KIND_LABEL,
  uploadKind,
} from '../lib/assets.js';
import { formatBytes } from '../lib/format.js';
import { Icon } from './icons.js';
import { Banner, Button, Empty, SelectField } from './ui.js';

interface UploadRow {
  key: number;
  name: string;
  size: number;
  progress: number;
  status: 'uploading' | 'done' | 'error';
  error?: string;
}

export interface AssetsPanelProps {
  api: ApiClient;
  projectId: string;
  spec: VideoSpec;
  uploaded: readonly AssetView[];
  selectedScene: Scene | undefined;
  onUploaded: (asset: AssetView) => void;
  onUseAsLogo: (id: string) => void;
  onUseAsMusic: (id: string) => void;
  onAddToScene: (sceneId: string, assetId: string) => void;
}

export function AssetsPanel(props: AssetsPanelProps) {
  const { api, projectId, spec, uploaded, selectedScene } = props;
  const [rows, setRows] = useState<UploadRow[]>([]);
  const [want, setWant] = useState<'image' | 'logo' | 'floorplan'>('image');
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const counter = useRef(0);

  const patchRow = (key: number, patch: Partial<UploadRow>) =>
    setRows((cur) => cur.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  async function uploadAll(files: File[]) {
    for (const file of files) {
      const key = ++counter.current;
      const problem = checkUploadFile(file);
      setRows((cur) => [
        {
          key,
          name: file.name,
          size: file.size,
          progress: 0,
          status: problem ? 'error' : 'uploading',
          ...(problem ? { error: problem } : {}),
        },
        ...cur,
      ]);
      if (problem) continue;
      try {
        const res = await api.uploadAsset(projectId, file, uploadKind(file, want), (p) =>
          patchRow(key, { progress: p.loaded / p.total }),
        );
        patchRow(key, { status: 'done', progress: 1 });
        props.onUploaded(res.asset);
      } catch (e) {
        patchRow(key, {
          status: 'error',
          error: friendlyError(e instanceof ApiRequestError ? e : e, {
            origin: window.location.origin,
            baseUrl: api.baseUrl,
          }),
        });
      }
    }
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    void uploadAll([...e.dataTransfer.files]);
  };

  const images = spec.assets.filter((a) => a.kind !== 'audio');
  const audio = spec.assets.filter((a) => a.kind === 'audio');

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="section">
        <h3>Tải lên</h3>
        <div className="stack">
          <SelectField
            label="Ảnh sắp tải là"
            value={want}
            options={[
              { value: 'image', label: 'Ảnh dự án' },
              { value: 'floorplan', label: 'Mặt bằng căn hộ' },
              { value: 'logo', label: 'Logo' },
            ]}
            onChange={setWant}
            hint="Âm thanh (MP3, M4A, WAV) được nhận dạng tự động."
          />
          <div
            className={`dropzone${over ? ' over' : ''}`}
            role="button"
            tabIndex={0}
            onClick={() => input.current?.click()}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={onDrop}
          >
            <Icon name="upload" size={26} />
            <div style={{ fontWeight: 600, marginTop: 4 }}>
              Kéo thả file vào đây hoặc bấm để chọn
            </div>
            <div className="small">Ảnh hoặc nhạc, mỗi file tối đa 25 MB</div>
          </div>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            accept={ACCEPT_UPLOAD}
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = '';
              void uploadAll(files);
            }}
          />
          {rows.length > 0 ? (
            <div className="stack" style={{ gap: 8 }} aria-live="polite">
              {rows.slice(0, 6).map((r) => (
                <div key={r.key}>
                  <div className="upload-row">
                    <span
                      style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                    >
                      {r.name}
                    </span>
                    <span
                      className={
                        r.status === 'error' ? 'chip bad' : r.status === 'done' ? 'chip ok' : 'chip'
                      }
                    >
                      {r.status === 'done'
                        ? 'Xong'
                        : r.status === 'error'
                          ? 'Lỗi'
                          : `${Math.round(r.progress * 100)}%`}
                    </span>
                  </div>
                  {r.status === 'uploading' ? (
                    <div
                      className="progress"
                      role="progressbar"
                      aria-valuenow={Math.round(r.progress * 100)}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label={`Đang tải ${r.name}`}
                    >
                      <span style={{ width: `${r.progress * 100}%` }} />
                    </div>
                  ) : null}
                  {r.error ? <Banner kind="error">{r.error}</Banner> : null}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      <div className="section">
        <h3>Ảnh ({images.length})</h3>
        {images.length === 0 ? (
          <Empty title="Chưa có ảnh">Tải ảnh dự án, mặt bằng hoặc logo ở trên.</Empty>
        ) : (
          <div className="asset-grid">
            {images.map((a) => {
              const url = assetDisplayUrl(a, uploaded);
              const server = uploaded.find((u) => `asset:${u.id}` === a.url);
              return (
                <div className="asset" key={a.id}>
                  <span
                    className="thumb"
                    style={url ? { backgroundImage: `url("${url}")` } : undefined}
                  >
                    {!url ? <Icon name="image" size={26} /> : null}
                  </span>
                  <span className="cap">
                    <span className="n" style={{ display: 'block' }} title={a.alt ?? a.id}>
                      {a.alt ?? a.id}
                    </span>
                    <span className="muted">
                      {KIND_LABEL[a.kind]}
                      {server
                        ? ` · ${formatBytes(server.sizeBytes)}`
                        : a.url.startsWith('sample/')
                          ? ' · mẫu'
                          : ''}
                    </span>
                    <span className="row wrap" style={{ marginTop: 4 }}>
                      {selectedScene?.type === 'photo_kenburns' && a.kind !== 'logo' ? (
                        <Button
                          size="sm"
                          onClick={() => props.onAddToScene(selectedScene.id, a.id)}
                        >
                          Thêm vào cảnh
                        </Button>
                      ) : null}
                      {selectedScene?.type === 'floorplan_reveal' && a.kind !== 'logo' ? (
                        <Button
                          size="sm"
                          onClick={() => props.onAddToScene(selectedScene.id, a.id)}
                        >
                          Dùng làm mặt bằng
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant={spec.brand.logoAssetId === a.id ? 'primary' : 'default'}
                        onClick={() => props.onUseAsLogo(a.id)}
                      >
                        {spec.brand.logoAssetId === a.id ? 'Đang là logo' : 'Đặt làm logo'}
                      </Button>
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="section">
        <h3>Âm thanh ({audio.length})</h3>
        {audio.length === 0 ? (
          <p className="muted">Chưa có nhạc nền. Tải file MP3, M4A hoặc WAV lên.</p>
        ) : (
          <div className="stack" style={{ gap: 8 }}>
            {audio.map((a) => {
              const url = assetDisplayUrl(a, uploaded);
              return (
                <div className="sub-card" key={a.id}>
                  <div className="row">
                    <Icon name="music" />
                    <strong
                      className="grow"
                      style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}
                    >
                      {a.alt ?? a.id}
                    </strong>
                    <Button
                      size="sm"
                      variant={spec.audio?.musicAssetId === a.id ? 'primary' : 'default'}
                      onClick={() => props.onUseAsMusic(a.id)}
                    >
                      {spec.audio?.musicAssetId === a.id ? 'Đang là nhạc nền' : 'Dùng làm nhạc nền'}
                    </Button>
                  </div>
                  {url ? (
                    <audio controls preload="none" src={url} style={{ width: '100%' }} />
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
