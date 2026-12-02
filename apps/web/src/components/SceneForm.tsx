import { useEffect, useMemo, useState } from 'react';
import type { LngLat, Scene, VideoSpec } from '@geovideo/scene-spec';
import { AmenityIcon, ICON_NAMES } from '@geovideo/templates';
import type { AssetView } from '../lib/api.js';
import { assetDisplayUrl } from '../lib/assets.js';
import {
  emptyToUndefined,
  formatNumber,
  formatRadiusList,
  normalizeUrl,
  parseRadiusList,
} from '../lib/form-helpers.js';
import { narrationHint, narrationStats } from '../lib/narration.js';
import { offsetLngLat, sceneTypeInfo } from '../lib/spec-edit.js';
import type { ScenePatch } from '../lib/spec-edit.js';
import type { SpecIssue } from '../lib/spec-validate.js';
import { AssetPicker } from './AssetPicker.js';
import { Icon, SCENE_ICON } from './icons.js';
import { LngLatField } from './LngLatField.js';
import { Banner, Button, Field, NumberField, SelectField, TextField, usePopover } from './ui.js';

type SceneOf<T extends Scene['type']> = Extract<Scene, { type: T }>;

export interface SceneFormProps {
  spec: VideoSpec;
  scene: Scene;
  index: number;
  issues: SpecIssue[];
  uploaded: readonly AssetView[];
  onPatch: (patch: ScenePatch, key?: string) => void;
  onReplace: (scene: Scene) => void;
  onOpenAssets: () => void;
  onResolveRoutes: (sceneId: string, force: boolean) => Promise<string>;
}

const TRANSITIONS = [
  { value: 'none', label: 'Cắt thẳng (không hiệu ứng)' },
  { value: 'fade', label: 'Mờ dần' },
  { value: 'slide', label: 'Trượt' },
  { value: 'zoom', label: 'Phóng to' },
] as const;

const CATEGORIES = [
  { value: 'school', label: 'Trường học' },
  { value: 'hospital', label: 'Bệnh viện' },
  { value: 'mall', label: 'Trung tâm thương mại' },
  { value: 'airport', label: 'Sân bay' },
  { value: 'metro', label: 'Ga metro' },
  { value: 'highway', label: 'Đường cao tốc' },
  { value: 'park', label: 'Công viên' },
  { value: 'other', label: 'Khác' },
] as const;

const MODES = [
  { value: 'drive', label: 'Ô tô' },
  { value: 'walk', label: 'Đi bộ' },
  { value: 'metro', label: 'Metro' },
] as const;

const ICON_LABEL: Record<string, string> = {
  pool: 'Hồ bơi',
  dumbbell: 'Phòng gym',
  tree: 'Cây xanh',
  school: 'Trường học',
  shop: 'Mua sắm',
  shield: 'An ninh',
  parking: 'Bãi xe',
  playground: 'Sân chơi',
  bbq: 'BBQ',
  spa: 'Spa',
  garden: 'Vườn',
  wifi: 'Wifi',
  elevator: 'Thang máy',
  cafe: 'Cà phê',
  hospital: 'Y tế',
  star: 'Khác',
  check: 'Dấu tick',
};

/** Message of the first schema issue under `scenes.<index>.<field>` (field "durationSec", "target"...). */
function useFieldErrors(issues: SpecIssue[], index: number) {
  return useMemo(() => {
    const prefix = `scenes.${index}.`;
    return (field: string): string | undefined =>
      issues.find((i) => i.path === `${prefix}${field}` || i.path.startsWith(`${prefix}${field}.`))
        ?.message;
  }, [issues, index]);
}

type Err = (field: string) => string | undefined;

function swap<T>(list: readonly T[], a: number, b: number): T[] {
  const out = [...list];
  const x = out[a];
  const y = out[b];
  if (x === undefined || y === undefined) return out;
  out[a] = y;
  out[b] = x;
  return out;
}

export function SceneForm(props: SceneFormProps) {
  const { scene, index, spec, issues } = props;
  const err = useFieldErrors(issues, index);
  const info = sceneTypeInfo(scene.type);
  const stats = narrationStats(scene.narration, scene.durationSec);
  const t = scene.transition;
  const [idDraft, setIdDraft] = useState(scene.id);
  useEffect(() => setIdDraft(scene.id), [scene.id]);
  const idTaken = idDraft !== scene.id && spec.scenes.some((s) => s.id === idDraft);

  return (
    <div className="stack" style={{ gap: 0 }}>
      <div className="section">
        <h3>
          <Icon name={SCENE_ICON[scene.type]} /> {info.label}
        </h3>
        {issues.length > 0 ? (
          <Banner kind="error" title="Cảnh này cần sửa">
            <ul>
              {issues.map((i, k) => (
                <li key={k}>
                  {i.where.replace(/^Scene \d+ \([^)]*\) ?›? ?/, '') || 'Cảnh'}: {i.message}
                </li>
              ))}
            </ul>
          </Banner>
        ) : (
          <p className="muted small">{info.hint}</p>
        )}
      </div>

      <div className="section">
        <h3>Thời gian và chuyển cảnh</h3>
        <div className="stack">
          <NumberField
            label="Thời lượng"
            suffix="giây"
            value={scene.durationSec}
            min={0.5}
            max={120}
            decimals={1}
            error={err('durationSec')}
            onChange={(v) =>
              v !== undefined && props.onPatch({ durationSec: v }, `${scene.id}.dur`)
            }
          />
          {index > 0 ? (
            <div className="grid2">
              <SelectField
                label="Chuyển từ cảnh trước"
                value={t?.type ?? 'none'}
                options={TRANSITIONS}
                error={err('transition')}
                onChange={(type) =>
                  props.onPatch({
                    transition:
                      type === 'none' ? undefined : { type, durationSec: t?.durationSec || 1 },
                  })
                }
              />
              <NumberField
                label="Kéo dài"
                suffix="giây"
                value={t && t.type !== 'none' ? t.durationSec : undefined}
                min={0.2}
                max={5}
                decimals={1}
                allowEmpty
                onChange={(v) =>
                  t &&
                  t.type !== 'none' &&
                  v !== undefined &&
                  props.onPatch({ transition: { ...t, durationSec: v } }, `${scene.id}.tdur`)
                }
              />
            </div>
          ) : (
            <p className="muted small">Cảnh đầu tiên không có chuyển cảnh.</p>
          )}
        </div>
      </div>

      <div className="section">
        <h3>Lời đọc</h3>
        <TextField
          label="Nội dung giọng đọc (tiếng Việt)"
          multiline
          rows={4}
          value={scene.narration ?? ''}
          placeholder="Để trống nếu cảnh này không có lời đọc."
          hint={narrationHint(stats)}
          hintTone={stats.level === 'over' ? 'bad' : stats.level === 'tight' ? 'warn' : undefined}
          error={err('narration')}
          onChange={(v) => props.onPatch({ narration: emptyToUndefined(v) }, `${scene.id}.narr`)}
        />
        {stats.level === 'over' || stats.level === 'tight' ? (
          <div style={{ marginTop: 8 }}>
            <Button
              size="sm"
              onClick={() =>
                props.onPatch({
                  durationSec: Math.min(120, Math.max(scene.durationSec, stats.suggestedSec)),
                })
              }
            >
              Kéo dài cảnh tới {formatNumber(stats.suggestedSec, 1)} giây
            </Button>
          </div>
        ) : null}
      </div>

      <div className="section">
        <h3>Nội dung cảnh</h3>
        <TypeFields {...props} err={err} />
      </div>

      <div className="section">
        <details className="advanced">
          <summary>Nâng cao</summary>
          <div className="stack" style={{ marginTop: 8 }}>
            <TextField
              label="Mã cảnh"
              value={idDraft}
              hint="Tên gọi nội bộ, không hiện trong video."
              error={idTaken ? 'Mã này đã dùng cho cảnh khác.' : undefined}
              onChange={setIdDraft}
              onCommit={(v) => {
                const next = v.trim();
                if (next && next !== scene.id && !spec.scenes.some((s) => s.id === next)) {
                  props.onPatch({ id: next });
                } else setIdDraft(scene.id);
              }}
            />
            <SceneJson scene={scene} onApply={props.onReplace} />
          </div>
        </details>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ per type

function TypeFields(props: SceneFormProps & { err: Err }) {
  const { scene, err } = props;
  switch (scene.type) {
    case 'globe_zoom_in':
      return <GlobeFields {...props} scene={scene} err={err} />;
    case 'location_highlight':
      return <LocationFields {...props} scene={scene} err={err} />;
    case 'connectivity':
      return <ConnectivityFields {...props} scene={scene} err={err} />;
    case 'amenities_grid':
      return <AmenitiesFields {...props} scene={scene} err={err} />;
    case 'photo_kenburns':
      return <PhotoFields {...props} scene={scene} err={err} />;
    case 'floorplan_reveal':
      return <FloorplanFields {...props} scene={scene} err={err} />;
    case 'progress_timeline':
      return <ProgressFields {...props} scene={scene} err={err} />;
    case 'price_cta':
      return <CtaFields {...props} scene={scene} err={err} />;
  }
}

function GlobeFields({
  scene,
  spec,
  err,
  onPatch,
}: SceneFormProps & { scene: SceneOf<'globe_zoom_in'>; err: Err }) {
  return (
    <div className="stack">
      <LngLatField
        label="Điểm zoom tới"
        value={scene.target}
        near={spec.project.location}
        error={err('target')}
        // the flight path follows the target: dropping the old camera lets the default path fly there
        onChange={(target) => onPatch({ target, camera: undefined })}
      />
      <TextField
        label="Nhãn hiện trong video"
        value={scene.label ?? ''}
        placeholder="Ví dụ: Thủ Đức, TP. Hồ Chí Minh"
        error={err('label')}
        onChange={(v) => onPatch({ label: emptyToUndefined(v) }, `${scene.id}.label`)}
      />
      <p className="muted small">
        Camera bay tự động từ quả địa cầu xuống điểm này. Muốn chỉnh tay đường bay, mở mục Nâng cao.
      </p>
    </div>
  );
}

/** Text field for a list of numbers: keeps what is typed, reports the parsed list. */
function RadiusField({
  value,
  onChange,
  error,
}: {
  value: number[] | undefined;
  onChange: (v: number[] | undefined) => void;
  error?: string | undefined;
}) {
  const [text, setText] = useState(formatRadiusList(value));
  const [focus, setFocus] = useState(false);
  useEffect(() => {
    if (!focus) setText(formatRadiusList(value));
  }, [value, focus]);
  return (
    <Field
      label="Vòng bán kính"
      hint="Các mốc cách dự án, tính bằng km, cách nhau bằng dấu phẩy. Để trống để ẩn vòng."
      error={error}
    >
      <input
        className="input"
        value={text}
        placeholder="1, 3, 5"
        aria-label="Vòng bán kính (km)"
        onFocus={() => setFocus(true)}
        onBlur={() => setFocus(false)}
        onChange={(e) => {
          setText(e.target.value);
          onChange(parseRadiusList(e.target.value));
        }}
      />
    </Field>
  );
}

function LocationFields({
  scene,
  spec,
  err,
  onPatch,
}: SceneFormProps & { scene: SceneOf<'location_highlight'>; err: Err }) {
  return (
    <div className="stack">
      <LngLatField
        label="Tâm bản đồ"
        value={scene.center}
        near={spec.project.location}
        error={err('center')}
        onChange={(center) => onPatch({ center })}
      />
      <NumberField
        label="Mức zoom"
        value={scene.zoom}
        min={0}
        max={22}
        decimals={1}
        hint="Càng lớn càng gần (15 - 16 là cấp phường)."
        error={err('zoom')}
        onChange={(v) => v !== undefined && onPatch({ zoom: v }, `${scene.id}.zoom`)}
      />
      <TextField
        label="Tên trên ghim"
        value={scene.pinLabel ?? ''}
        error={err('pinLabel')}
        onChange={(v) => onPatch({ pinLabel: emptyToUndefined(v) }, `${scene.id}.pin`)}
      />
      <RadiusField
        value={scene.showRadiusKm}
        error={err('showRadiusKm')}
        onChange={(v) => onPatch({ showRadiusKm: v }, `${scene.id}.rings`)}
      />
      <Field
        label="Ranh giới dự án"
        hint={
          scene.boundary
            ? `Đang có ranh giới (${scene.boundary[0]?.length ?? 0} điểm). Ranh chi tiết hơn: sửa trong mục Nâng cao (JSON).`
            : 'Chưa có ranh giới.'
        }
        error={err('boundary')}
      >
        <div className="row wrap">
          <Button
            size="sm"
            onClick={() => {
              const c = scene.center;
              const d = 0.0009; // about 100 m
              const ring = [
                offsetLngLat(c, -d, d),
                offsetLngLat(c, d, d),
                offsetLngLat(c, d, -d),
                offsetLngLat(c, -d, -d),
              ];
              onPatch({ boundary: [[...ring, ring[0] as LngLat]] });
            }}
          >
            {scene.boundary ? 'Đặt lại hình vuông 200 m' : 'Vẽ hình vuông 200 m quanh tâm'}
          </Button>
          {scene.boundary ? (
            <Button size="sm" variant="ghost" onClick={() => onPatch({ boundary: undefined })}>
              Bỏ ranh giới
            </Button>
          ) : null}
        </div>
      </Field>
    </div>
  );
}

function ConnectivityFields({
  scene,
  spec,
  err,
  onPatch,
  onResolveRoutes,
}: SceneFormProps & { scene: SceneOf<'connectivity'>; err: Err }) {
  const [busy, setBusy] = useState<'missing' | 'all' | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const dests = scene.destinations;
  const patchDest = (i: number, patch: Record<string, unknown>, dropRoute = false) => {
    const next = dests.map((d, j) => {
      if (j !== i) return d;
      const copy: Record<string, unknown> = { ...d };
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) delete copy[k];
        else copy[k] = v;
      }
      if (dropRoute) delete copy['route'];
      return copy as typeof d;
    });
    onPatch(
      { destinations: next },
      patch['name'] !== undefined ? `${scene.id}.d${i}.name` : undefined,
    );
  };
  const missing = dests.filter((d) => !d.route).length;

  async function resolve(force: boolean) {
    setBusy(force ? 'all' : 'missing');
    setStatus(null);
    try {
      setStatus({ ok: true, text: await onResolveRoutes(scene.id, force) });
    } catch (e) {
      setStatus({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="stack">
      <LngLatField
        label="Điểm xuất phát (dự án)"
        value={scene.origin}
        near={spec.project.location}
        error={err('origin')}
        // routes start at the origin: they are stale once it moves
        onChange={(origin) =>
          onPatch({
            origin,
            destinations: dests.map((d) => {
              const copy: Record<string, unknown> = { ...d };
              delete copy['route'];
              return copy as typeof d;
            }),
          })
        }
      />
      {dests.map((d, i) => (
        <div className="sub-card" key={i}>
          <div className="row">
            <strong className="grow">Điểm đến {i + 1}</strong>
            <Button
              size="sm"
              variant="ghost"
              icon="up"
              aria-label="Chuyển lên"
              disabled={i === 0}
              onClick={() => onPatch({ destinations: swap(dests, i, i - 1) })}
            />
            <Button
              size="sm"
              variant="ghost"
              icon="down"
              aria-label="Chuyển xuống"
              disabled={i === dests.length - 1}
              onClick={() => onPatch({ destinations: swap(dests, i, i + 1) })}
            />
            <Button
              size="sm"
              variant="ghost"
              icon="trash"
              aria-label="Xoá điểm đến"
              disabled={dests.length <= 1}
              onClick={() => onPatch({ destinations: dests.filter((_, j) => j !== i) })}
            />
          </div>
          <TextField
            label="Tên"
            value={d.name}
            error={err(`destinations.${i}.name`)}
            onChange={(v) => patchDest(i, { name: v })}
          />
          <div className="grid2">
            <SelectField
              label="Loại"
              value={d.category}
              options={CATEGORIES}
              onChange={(category) => patchDest(i, { category })}
            />
            <SelectField
              label="Đi bằng"
              value={d.mode ?? 'drive'}
              options={MODES}
              onChange={(mode) => patchDest(i, { mode }, true)}
            />
          </div>
          <NumberField
            label="Thời gian di chuyển"
            suffix="phút"
            value={d.travelMinutes}
            min={1}
            max={600}
            decimals={0}
            allowEmpty
            error={err(`destinations.${i}.travelMinutes`)}
            onChange={(v) => patchDest(i, { travelMinutes: v })}
          />
          <LngLatField
            label="Vị trí"
            value={d.location}
            near={scene.origin}
            error={err(`destinations.${i}.location`)}
            onChange={(location, place) =>
              patchDest(
                i,
                {
                  location,
                  ...(place && (d.name === '' || /^Điểm đến/.test(d.name))
                    ? { name: place.displayName.split(',')[0] ?? d.name }
                    : {}),
                },
                true,
              )
            }
          />
          <span className={`chip ${d.route ? 'ok' : 'warn'}`} style={{ alignSelf: 'flex-start' }}>
            {d.route ? `Có đường đi (${d.route.length} điểm)` : 'Chưa có đường đi: sẽ vẽ cung cong'}
          </span>
        </div>
      ))}
      <div>
        <Button
          size="sm"
          icon="plus"
          onClick={() =>
            onPatch({
              destinations: [
                ...dests,
                {
                  name: 'Điểm đến mới',
                  location: offsetLngLat(scene.origin, 0.015 * (dests.length + 1), 0.008),
                  category: 'other',
                  mode: 'drive',
                },
              ],
            })
          }
        >
          Thêm điểm đến
        </Button>
      </div>
      <div className="sub-card">
        <strong>Đường đi và thời gian</strong>
        <p className="muted small">
          Lấy đường đi thật từ bản đồ (OSRM, chỉ gửi toạ độ). Số phút được điền nếu bạn chưa nhập.
          Đi bộ tính 4,8 km/giờ.
        </p>
        <div className="row wrap">
          <Button
            size="sm"
            variant="primary"
            icon="route"
            loading={busy === 'missing'}
            disabled={busy !== null || missing === 0}
            onClick={() => void resolve(false)}
          >
            Lấy đường đi ({missing} điểm chưa có)
          </Button>
          <Button
            size="sm"
            loading={busy === 'all'}
            disabled={busy !== null}
            onClick={() => void resolve(true)}
          >
            Lấy lại tất cả
          </Button>
        </div>
        {status ? <Banner kind={status.ok ? 'success' : 'error'}>{status.text}</Banner> : null}
      </div>
    </div>
  );
}

function IconPicker({
  value,
  onChange,
}: {
  value: string | undefined;
  onChange: (v: string | undefined) => void;
}) {
  const pop = usePopover();
  return (
    <div className="add-stop" ref={pop.ref}>
      <Button
        size="sm"
        aria-haspopup="listbox"
        aria-expanded={pop.open}
        aria-label={`Biểu tượng: ${value ? (ICON_LABEL[value] ?? value) : 'tự chọn theo tên'}`}
        onClick={() => pop.setOpen(!pop.open)}
      >
        <AmenityIcon name={value} size={18} color="currentColor" />
      </Button>
      {pop.open ? (
        <div className="menu" role="listbox" style={{ left: 0, top: 34, width: 290 }}>
          <div className="icon-grid">
            {ICON_NAMES.map((name) => (
              <button
                type="button"
                key={name}
                aria-pressed={value === name}
                onClick={() => {
                  onChange(name);
                  pop.setOpen(false);
                }}
              >
                <AmenityIcon name={name} size={22} color="currentColor" />
                <span>{ICON_LABEL[name] ?? name}</span>
              </button>
            ))}
          </div>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              onChange(undefined);
              pop.setOpen(false);
            }}
          >
            Tự chọn theo tên
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function AmenitiesFields({
  scene,
  err,
  onPatch,
}: SceneFormProps & { scene: SceneOf<'amenities_grid'>; err: Err }) {
  const items = scene.items;
  const setItem = (i: number, patch: { name?: string; icon?: string | undefined }, key?: string) =>
    onPatch(
      {
        items: items.map((it, j) => {
          if (j !== i) return it;
          const next: { name: string; icon?: string } = {
            ...it,
            ...('name' in patch ? { name: patch.name as string } : {}),
          };
          if ('icon' in patch) {
            if (patch.icon === undefined) delete next.icon;
            else next.icon = patch.icon;
          }
          return next;
        }),
      },
      key,
    );
  return (
    <div className="stack">
      <TextField
        label="Tiêu đề"
        value={scene.title}
        error={err('title')}
        onChange={(v) => onPatch({ title: v }, `${scene.id}.title`)}
      />
      <Field label={`Tiện ích (${items.length})`} error={err('items')}>
        <div className="stack" style={{ gap: 6 }}>
          {items.map((it, i) => (
            <div className="row" key={i}>
              <IconPicker value={it.icon} onChange={(icon) => setItem(i, { icon })} />
              <input
                className="input"
                aria-label={`Tên tiện ích ${i + 1}`}
                value={it.name}
                onChange={(e) => setItem(i, { name: e.target.value }, `${scene.id}.item${i}`)}
              />
              <Button
                size="sm"
                variant="ghost"
                icon="up"
                aria-label="Chuyển lên"
                disabled={i === 0}
                onClick={() => onPatch({ items: swap(items, i, i - 1) })}
              />
              <Button
                size="sm"
                variant="ghost"
                icon="down"
                aria-label="Chuyển xuống"
                disabled={i === items.length - 1}
                onClick={() => onPatch({ items: swap(items, i, i + 1) })}
              />
              <Button
                size="sm"
                variant="ghost"
                icon="trash"
                aria-label="Xoá tiện ích"
                disabled={items.length <= 1}
                onClick={() => onPatch({ items: items.filter((_, j) => j !== i) })}
              />
            </div>
          ))}
        </div>
      </Field>
      <div>
        <Button
          size="sm"
          icon="plus"
          onClick={() => onPatch({ items: [...items, { name: 'Tiện ích mới', icon: 'star' }] })}
        >
          Thêm tiện ích
        </Button>
      </div>
      {items.length > 8 ? (
        <p className="muted small">Nhiều hơn 8 tiện ích sẽ làm chữ nhỏ, khó đọc trong video.</p>
      ) : null}
    </div>
  );
}

function PhotoFields({
  scene,
  spec,
  uploaded,
  err,
  onPatch,
  onOpenAssets,
}: SceneFormProps & { scene: SceneOf<'photo_kenburns'>; err: Err }) {
  const [picking, setPicking] = useState(false);
  const captions = scene.assetIds.map((_, i) => scene.captions?.[i] ?? '');
  const commit = (ids: string[], caps: string[], key?: string) =>
    onPatch(
      {
        assetIds: ids,
        captions: caps.some((c) => c.trim() !== '') ? caps.slice(0, ids.length) : undefined,
      },
      key,
    );
  return (
    <div className="stack">
      <Field
        label={`Ảnh (${scene.assetIds.length})`}
        error={err('assetIds')}
        hint="Các ảnh chạy lần lượt trong cảnh, mỗi ảnh có chuyển động zoom nhẹ."
      >
        <div className="stack" style={{ gap: 8 }}>
          {scene.assetIds.map((id, i) => {
            const asset = spec.assets.find((a) => a.id === id);
            const url = asset ? assetDisplayUrl(asset, uploaded) : null;
            return (
              <div className="sub-card" key={`${id}-${i}`}>
                <div className="thumb-row">
                  <span
                    className="thumb"
                    style={url ? { backgroundImage: `url("${url}")` } : undefined}
                  />
                  <span style={{ minWidth: 0 }}>
                    <strong
                      style={{
                        display: 'block',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {asset?.alt ?? id}
                    </strong>
                    {!asset ? (
                      <span style={{ color: 'var(--danger)' }}>
                        Ảnh không còn trong danh sách tài nguyên
                      </span>
                    ) : null}
                  </span>
                  <span className="row">
                    <Button
                      size="sm"
                      variant="ghost"
                      icon="up"
                      aria-label="Chuyển lên"
                      disabled={i === 0}
                      onClick={() =>
                        commit(swap(scene.assetIds, i, i - 1), swap(captions, i, i - 1))
                      }
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      icon="down"
                      aria-label="Chuyển xuống"
                      disabled={i === scene.assetIds.length - 1}
                      onClick={() =>
                        commit(swap(scene.assetIds, i, i + 1), swap(captions, i, i + 1))
                      }
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      icon="trash"
                      aria-label="Bỏ ảnh"
                      disabled={scene.assetIds.length <= 1}
                      onClick={() =>
                        commit(
                          scene.assetIds.filter((_, j) => j !== i),
                          captions.filter((_, j) => j !== i),
                        )
                      }
                    />
                  </span>
                </div>
                <input
                  className="input"
                  aria-label={`Chú thích ảnh ${i + 1}`}
                  placeholder="Chú thích (không bắt buộc)"
                  value={captions[i] ?? ''}
                  onChange={(e) =>
                    commit(
                      scene.assetIds,
                      captions.map((c, j) => (j === i ? e.target.value : c)),
                      `${scene.id}.cap${i}`,
                    )
                  }
                />
              </div>
            );
          })}
        </div>
      </Field>
      <div>
        <Button size="sm" icon="plus" onClick={() => setPicking(true)}>
          Thêm ảnh
        </Button>
      </div>
      {picking ? (
        <AssetPicker
          title="Chọn ảnh để thêm"
          spec={spec}
          uploaded={uploaded}
          kinds={['image']}
          onClose={() => setPicking(false)}
          onOpenAssets={onOpenAssets}
          onPick={(id) => {
            setPicking(false);
            commit([...scene.assetIds, id], [...captions, '']);
          }}
        />
      ) : null}
    </div>
  );
}

function FloorplanFields({
  scene,
  spec,
  uploaded,
  err,
  onPatch,
  onOpenAssets,
}: SceneFormProps & { scene: SceneOf<'floorplan_reveal'>; err: Err }) {
  const [picking, setPicking] = useState(false);
  const asset = spec.assets.find((a) => a.id === scene.assetId);
  const url = asset ? assetDisplayUrl(asset, uploaded) : null;
  return (
    <div className="stack">
      <Field label="Ảnh mặt bằng" error={err('assetId')}>
        <div className="thumb-row">
          <span className="thumb" style={url ? { backgroundImage: `url("${url}")` } : undefined} />
          <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {asset?.alt ?? (scene.assetId || 'Chưa chọn')}
          </span>
          <Button size="sm" onClick={() => setPicking(true)}>
            Đổi ảnh
          </Button>
        </div>
      </Field>
      <TextField
        label="Tiêu đề"
        value={scene.title ?? ''}
        placeholder="Căn hộ 2 phòng ngủ"
        error={err('title')}
        onChange={(v) => onPatch({ title: emptyToUndefined(v) }, `${scene.id}.title`)}
      />
      <TextField
        label="Diện tích"
        value={scene.areaText ?? ''}
        placeholder="68 m²"
        error={err('areaText')}
        onChange={(v) => onPatch({ areaText: emptyToUndefined(v) }, `${scene.id}.area`)}
      />
      {picking ? (
        <AssetPicker
          title="Chọn ảnh mặt bằng"
          spec={spec}
          uploaded={uploaded}
          kinds={['floorplan', 'image']}
          selected={scene.assetId}
          onClose={() => setPicking(false)}
          onOpenAssets={onOpenAssets}
          onPick={(id) => {
            setPicking(false);
            onPatch({ assetId: id });
          }}
        />
      ) : null}
    </div>
  );
}

function ProgressFields({
  scene,
  err,
  onPatch,
}: SceneFormProps & { scene: SceneOf<'progress_timeline'>; err: Err }) {
  const ms = scene.milestones;
  const set = (i: number, patch: Partial<(typeof ms)[number]>) =>
    onPatch(
      { milestones: ms.map((m, j) => (j === i ? { ...m, ...patch } : m)) },
      patch.label !== undefined ? `${scene.id}.ms${i}` : undefined,
    );
  return (
    <div className="stack">
      <Field label={`Mốc tiến độ (${ms.length})`} error={err('milestones')}>
        <div className="stack" style={{ gap: 8 }}>
          {ms.map((m, i) => (
            <div className="sub-card" key={i}>
              <div className="row">
                <label className="sr-only" htmlFor={`ms-date-${i}`}>
                  Ngày mốc {i + 1}
                </label>
                <input
                  id={`ms-date-${i}`}
                  type="date"
                  className="input"
                  value={m.date}
                  onChange={(e) => e.target.value && set(i, { date: e.target.value })}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  icon="up"
                  aria-label="Chuyển lên"
                  disabled={i === 0}
                  onClick={() => onPatch({ milestones: swap(ms, i, i - 1) })}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  icon="down"
                  aria-label="Chuyển xuống"
                  disabled={i === ms.length - 1}
                  onClick={() => onPatch({ milestones: swap(ms, i, i + 1) })}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  icon="trash"
                  aria-label="Xoá mốc"
                  disabled={ms.length <= 1}
                  onClick={() => onPatch({ milestones: ms.filter((_, j) => j !== i) })}
                />
              </div>
              <input
                className="input"
                aria-label={`Tên mốc ${i + 1}`}
                value={m.label}
                placeholder="Ví dụ: Cất nóc"
                onChange={(e) => set(i, { label: e.target.value })}
              />
              <label className="check">
                <input
                  type="checkbox"
                  checked={m.done}
                  onChange={(e) => set(i, { done: e.target.checked })}
                />
                <span>Đã hoàn thành</span>
              </label>
            </div>
          ))}
        </div>
      </Field>
      <div>
        <Button
          size="sm"
          icon="plus"
          onClick={() =>
            onPatch({
              milestones: [
                ...ms,
                { date: new Date().toISOString().slice(0, 10), label: 'Mốc mới', done: false },
              ],
            })
          }
        >
          Thêm mốc
        </Button>
      </div>
    </div>
  );
}

function CtaFields({
  scene,
  spec,
  err,
  onPatch,
}: SceneFormProps & { scene: SceneOf<'price_cta'>; err: Err }) {
  return (
    <div className="stack">
      <TextField
        label="Tiêu đề"
        value={scene.headline}
        error={err('headline')}
        onChange={(v) => onPatch({ headline: v }, `${scene.id}.head`)}
      />
      <TextField
        label="Giá"
        value={scene.priceText ?? ''}
        placeholder={spec.project.priceText ?? 'Từ 2,8 tỷ đồng/căn'}
        error={err('priceText')}
        onChange={(v) => onPatch({ priceText: emptyToUndefined(v) }, `${scene.id}.price`)}
      />
      <TextField
        label="Hotline"
        value={scene.hotline ?? ''}
        placeholder={spec.project.hotline ?? '0900 123 456'}
        error={err('hotline')}
        onChange={(v) => onPatch({ hotline: emptyToUndefined(v) }, `${scene.id}.hotline`)}
      />
      <TextField
        label="Đường dẫn cho mã QR"
        value={scene.qrUrl ?? ''}
        placeholder="https://ten-mien-du-an.vn"
        hint="Khách quét mã QR để mở trang này. Để trống nếu không cần mã."
        error={err('qrUrl')}
        onChange={(v) => onPatch({ qrUrl: emptyToUndefined(v) }, `${scene.id}.qr`)}
        onCommit={(v) => onPatch({ qrUrl: normalizeUrl(v) })}
      />
    </div>
  );
}

/** The scene as JSON, for what the form does not cover (camera keyframes, detailed boundary). */
function SceneJson({ scene, onApply }: { scene: Scene; onApply: (scene: Scene) => void }) {
  const original = useMemo(() => JSON.stringify(scene, null, 2), [scene]);
  const [text, setText] = useState(original);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setText(original);
    setError(null);
  }, [original]);
  return (
    <div className="stack" style={{ gap: 6 }}>
      <label style={{ fontWeight: 600, fontSize: 13 }} htmlFor="scene-json">
        JSON của cảnh
      </label>
      <textarea
        id="scene-json"
        className="textarea mono"
        rows={10}
        spellCheck={false}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {error ? (
        <div role="alert" style={{ color: 'var(--danger)', fontSize: 12 }}>
          {error}
        </div>
      ) : null}
      <div>
        <Button
          size="sm"
          disabled={text === original}
          onClick={() => {
            try {
              const parsed = JSON.parse(text) as Scene;
              if (
                typeof parsed !== 'object' ||
                parsed === null ||
                typeof parsed.type !== 'string'
              ) {
                throw new Error('Cần một đối tượng có trường "type".');
              }
              setError(null);
              onApply(parsed);
            } catch (e) {
              setError(`JSON chưa hợp lệ: ${e instanceof Error ? e.message : String(e)}`);
            }
          }}
        >
          Áp dụng JSON
        </Button>
      </div>
    </div>
  );
}
