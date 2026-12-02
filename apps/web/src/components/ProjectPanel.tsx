import { useState } from 'react';
import type { LngLat, VideoSpec } from '@geovideo/scene-spec';
import { assetDisplayUrl } from '../lib/assets.js';
import type { AssetView } from '../lib/api.js';
import { emptyToUndefined, formatNumber } from '../lib/form-helpers.js';
import {
  relocateSpec,
  updateAudio,
  updateBrand,
  updateMeta,
  updateProject,
} from '../lib/spec-edit.js';
import { FPTAI_VOICES, PIPER_VOICES, PROVIDER_LABEL } from '../lib/voices.js';
import { AssetPicker } from './AssetPicker.js';
import { LngLatField } from './LngLatField.js';
import {
  Banner,
  Button,
  Field,
  Modal,
  NumberField,
  SelectField,
  Segmented,
  Switch,
  TextField,
} from './ui.js';

export interface ProjectPanelProps {
  spec: VideoSpec;
  uploaded: readonly AssetView[];
  onChange: (spec: VideoSpec, key?: string) => void;
  onOpenAssets: () => void;
}

const ASPECTS = [
  { value: '16:9', label: '16:9 ngang' },
  { value: '9:16', label: '9:16 dọc' },
  { value: '1:1', label: '1:1 vuông' },
] as const;

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

function ColorField({
  label,
  value,
  onChange,
  error,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string | undefined;
}) {
  const six = /^#[0-9a-fA-F]{6}$/.test(value) ? value : '#000000';
  return (
    <Field label={label} error={error}>
      <div className="color-field">
        <input
          type="color"
          aria-label={`${label} (chọn màu)`}
          value={six}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
        />
        <input
          className={`input mono${HEX.test(value) ? '' : ' invalid'}`}
          aria-label={`${label} (mã màu)`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          spellCheck={false}
        />
      </div>
    </Field>
  );
}

export function ProjectPanel({ spec, uploaded, onChange, onOpenAssets }: ProjectPanelProps) {
  const [pendingLocation, setPendingLocation] = useState<LngLat | null>(null);
  const [pickLogo, setPickLogo] = useState(false);
  const voice = spec.audio?.voice;
  const provider = voice?.provider ?? 'piper';
  const voices = provider === 'fptai' ? FPTAI_VOICES : PIPER_VOICES;
  const music = spec.assets.find((a) => a.id === spec.audio?.musicAssetId);
  const audioAssets = spec.assets.filter((a) => a.kind === 'audio');
  const logo = spec.assets.find((a) => a.id === spec.brand.logoAssetId);
  const logoUrl = logo ? assetDisplayUrl(logo, uploaded) : null;

  return (
    <div className="stack" style={{ gap: 0 }}>
      <div className="section">
        <h3>Thông tin dự án</h3>
        <div className="stack">
          <TextField
            label="Tên dự án trong video"
            value={spec.project.name}
            onChange={(v) => onChange(updateProject(spec, { name: v }), 'p.name')}
          />
          <TextField
            label="Tiêu đề video"
            value={spec.meta.title}
            onChange={(v) => onChange(updateMeta(spec, { title: v }), 'm.title')}
            hint="Dùng làm tên file khi tải về."
          />
          <TextField
            label="Chủ đầu tư"
            value={spec.project.developer ?? ''}
            onChange={(v) =>
              onChange(updateProject(spec, { developer: emptyToUndefined(v) }), 'p.dev')
            }
          />
          <TextField
            label="Địa chỉ"
            multiline
            rows={2}
            value={spec.project.address ?? ''}
            onChange={(v) =>
              onChange(updateProject(spec, { address: emptyToUndefined(v) }), 'p.addr')
            }
          />
          <div className="grid2">
            <TextField
              label="Giá"
              value={spec.project.priceText ?? ''}
              onChange={(v) =>
                onChange(updateProject(spec, { priceText: emptyToUndefined(v) }), 'p.price')
              }
            />
            <TextField
              label="Hotline"
              value={spec.project.hotline ?? ''}
              onChange={(v) =>
                onChange(updateProject(spec, { hotline: emptyToUndefined(v) }), 'p.hot')
              }
            />
          </div>
          <LngLatField
            label="Vị trí dự án"
            value={spec.project.location}
            onChange={(p) => setPendingLocation(p)}
          />
        </div>
      </div>

      <div className="section">
        <h3>Khung hình</h3>
        <Field
          label="Tỉ lệ khung hình"
          hint="16:9 cho YouTube và web, 9:16 cho TikTok và Reels, 1:1 cho Facebook."
        >
          <Segmented
            label="Tỉ lệ khung hình"
            value={spec.meta.aspectRatio}
            options={ASPECTS}
            onChange={(aspectRatio) => onChange(updateMeta(spec, { aspectRatio }))}
          />
        </Field>
      </div>

      <div className="section">
        <h3>Thương hiệu</h3>
        <div className="stack">
          <div className="grid2">
            <ColorField
              label="Màu chính"
              value={spec.brand.primaryColor}
              onChange={(v) => onChange(updateBrand(spec, { primaryColor: v }), 'b.p')}
            />
            <ColorField
              label="Màu nhấn"
              value={spec.brand.secondaryColor}
              onChange={(v) => onChange(updateBrand(spec, { secondaryColor: v }), 'b.s')}
            />
          </div>
          <Field label="Logo">
            <div className="thumb-row">
              <span
                className="thumb"
                style={
                  logoUrl
                    ? {
                        backgroundImage: `url("${logoUrl}")`,
                        backgroundSize: 'contain',
                        backgroundRepeat: 'no-repeat',
                        backgroundColor: '#fff',
                      }
                    : undefined
                }
              />
              <span>{logo ? (logo.alt ?? logo.id) : 'Chưa có logo'}</span>
              <span className="row">
                <Button size="sm" onClick={() => setPickLogo(true)}>
                  Chọn
                </Button>
                {logo ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => onChange(updateBrand(spec, { logoAssetId: undefined }))}
                  >
                    Bỏ
                  </Button>
                ) : null}
              </span>
            </div>
          </Field>
        </div>
      </div>

      <div className="section">
        <h3>Nhạc nền</h3>
        <div className="stack">
          <SelectField
            label="Bài nhạc"
            value={spec.audio?.musicAssetId ?? ''}
            options={[
              { value: '', label: 'Không dùng nhạc nền' },
              ...audioAssets.map((a) => ({ value: a.id, label: a.alt ?? a.id })),
            ]}
            onChange={(id) =>
              onChange(updateAudio(spec, { musicAssetId: id === '' ? undefined : id }))
            }
            hint={
              audioAssets.length === 0 ? 'Chưa có file nhạc: tải lên ở tab Tài nguyên.' : undefined
            }
          />
          {audioAssets.length === 0 ? (
            <div>
              <Button size="sm" onClick={onOpenAssets}>
                Mở tab Tài nguyên
              </Button>
            </div>
          ) : null}
          {music ? (
            <Field
              label={`Âm lượng nhạc: ${Math.round((spec.audio?.musicVolume ?? 0.3) * 100)}%`}
              hint="Nhạc tự nhỏ đi khi có lời đọc."
            >
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={spec.audio?.musicVolume ?? 0.3}
                aria-label="Âm lượng nhạc"
                onChange={(e) =>
                  onChange(updateAudio(spec, { musicVolume: Number(e.target.value) }), 'a.vol')
                }
              />
            </Field>
          ) : null}
        </div>
      </div>

      <div className="section">
        <h3>Giọng đọc và phụ đề</h3>
        <div className="stack">
          <SelectField
            label="Nguồn giọng"
            value={provider}
            options={[
              { value: 'piper', label: PROVIDER_LABEL.piper },
              { value: 'fptai', label: PROVIDER_LABEL.fptai },
            ]}
            onChange={(p) =>
              onChange(
                updateAudio(spec, {
                  voice: {
                    provider: p,
                    voice: (p === 'fptai' ? FPTAI_VOICES : PIPER_VOICES)[0]?.id ?? '',
                  },
                }),
              )
            }
          />
          <SelectField
            label="Giọng"
            value={voice?.voice ?? voices[0]?.id ?? ''}
            options={voices.map((v) => ({ value: v.id, label: v.label }))}
            onChange={(v) =>
              onChange(
                updateAudio(spec, { voice: { ...(voice ?? { provider }), provider, voice: v } }),
              )
            }
          />
          {provider === 'fptai' ? (
            <NumberField
              label="Tốc độ đọc"
              hint="Từ -3 (chậm nhất) đến 3 (nhanh nhất), 0 là bình thường."
              value={voice?.speed ?? 0}
              min={-3}
              max={3}
              decimals={0}
              onChange={(v) =>
                v !== undefined &&
                onChange(
                  updateAudio(spec, {
                    voice: { provider, voice: voice?.voice ?? 'banmai', speed: Math.round(v) },
                  }),
                  'a.speed',
                )
              }
            />
          ) : (
            <Field
              label={`Tốc độ đọc: ${formatNumber(2 - (voice?.lengthScale ?? 1), 2)}x`}
              hint="Kéo sang phải để đọc nhanh hơn."
            >
              <input
                type="range"
                min={0.7}
                max={1.3}
                step={0.05}
                aria-label="Tốc độ đọc"
                value={2 - (voice?.lengthScale ?? 1)}
                onChange={(e) =>
                  onChange(
                    updateAudio(spec, {
                      voice: {
                        provider: 'piper',
                        voice: voice?.voice ?? PIPER_VOICES[0]?.id ?? '',
                        lengthScale: Math.round((2 - Number(e.target.value)) * 100) / 100,
                      },
                    }),
                    'a.speed',
                  )
                }
              />
            </Field>
          )}
          <Switch
            checked={spec.audio?.subtitles !== false}
            onChange={(v) => onChange(updateAudio(spec, { subtitles: v ? undefined : false }))}
          >
            Hiện phụ đề theo lời đọc
          </Switch>
        </div>
      </div>

      {pendingLocation ? (
        <Modal
          title="Đổi vị trí dự án"
          onClose={() => setPendingLocation(null)}
          footer={
            <>
              <Button
                onClick={() => {
                  onChange(updateProject(spec, { location: pendingLocation }));
                  setPendingLocation(null);
                }}
              >
                Chỉ đổi vị trí dự án
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  onChange(relocateSpec(spec, pendingLocation));
                  setPendingLocation(null);
                }}
              >
                Dời cả video tới đây
              </Button>
            </>
          }
        >
          <div className="stack">
            <p>
              Bạn muốn áp dụng vị trí mới cho riêng dự án, hay dời luôn bản đồ trong các cảnh (địa
              cầu, vị trí, kết nối)?
            </p>
            <Banner kind="warn">
              Dời cả video sẽ giữ nguyên khoảng cách tương đối của các điểm đến và xoá đường đi đã
              lấy. Bạn cần chọn lại vị trí từng điểm đến rồi bấm "Lấy đường đi".
            </Banner>
          </div>
        </Modal>
      ) : null}
      {pickLogo ? (
        <AssetPicker
          title="Chọn logo"
          spec={spec}
          uploaded={uploaded}
          kinds={['logo', 'image']}
          selected={spec.brand.logoAssetId}
          onClose={() => setPickLogo(false)}
          onOpenAssets={onOpenAssets}
          onPick={(id) => {
            setPickLogo(false);
            onChange(updateBrand(spec, { logoAssetId: id }));
          }}
        />
      ) : null}
    </div>
  );
}
