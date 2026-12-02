import { useState } from 'react';
import type { DragEvent, KeyboardEvent } from 'react';
import type { Scene, SceneType, VideoSpec } from '@geovideo/scene-spec';
import { SCENE_TYPES, canAddSceneType, sceneTypeInfo } from '../lib/spec-edit.js';
import { formatNumber } from '../lib/form-helpers.js';
import { Icon, SCENE_ICON } from './icons.js';
import { Button, usePopover } from './ui.js';

export const TRANSITION_LABEL: Record<string, string> = {
  none: 'Cắt thẳng',
  fade: 'Mờ dần',
  slide: 'Trượt',
  zoom: 'Phóng to',
};

function sceneSummary(scene: Scene): string {
  switch (scene.type) {
    case 'globe_zoom_in':
      return scene.label ?? 'Zoom vào dự án';
    case 'location_highlight':
      return scene.pinLabel ?? 'Bản đồ vị trí';
    case 'connectivity':
      return `${scene.destinations.length} điểm đến`;
    case 'amenities_grid':
      return scene.title;
    case 'photo_kenburns':
      return `${scene.assetIds.length} ảnh`;
    case 'floorplan_reveal':
      return scene.title ?? 'Mặt bằng';
    case 'progress_timeline':
      return `${scene.milestones.length} mốc`;
    case 'price_cta':
      return scene.headline;
  }
}

export interface SceneListProps {
  spec: VideoSpec;
  selectedId: string;
  invalidIds: ReadonlySet<string>;
  onSelect: (id: string) => void;
  onMove: (from: number, to: number) => void;
  onAdd: (type: SceneType, afterIndex: number) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
}

export function SceneList({
  spec,
  selectedId,
  invalidIds,
  onSelect,
  onMove,
  onAdd,
  onDuplicate,
  onDelete,
}: SceneListProps) {
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [drop, setDrop] = useState<{ index: number; after: boolean } | null>(null);
  const menu = usePopover();
  const selectedIndex = spec.scenes.findIndex((s) => s.id === selectedId);

  const onDragOver = (e: DragEvent<HTMLLIElement>, index: number) => {
    if (dragFrom === null) return;
    e.preventDefault();
    const r = e.currentTarget.getBoundingClientRect();
    setDrop({ index, after: e.clientY > r.top + r.height / 2 });
  };
  const onDrop = () => {
    if (dragFrom !== null && drop) {
      let to = drop.index + (drop.after ? 1 : 0);
      if (dragFrom < to) to -= 1; // removing the dragged item shifts the target up
      onMove(dragFrom, Math.max(0, Math.min(spec.scenes.length - 1, to)));
    }
    setDragFrom(null);
    setDrop(null);
  };
  const onKey = (e: KeyboardEvent<HTMLLIElement>, index: number, id: string) => {
    if (e.target !== e.currentTarget) return;
    if (e.altKey && e.key === 'ArrowUp') {
      e.preventDefault();
      onMove(index, index - 1);
    } else if (e.altKey && e.key === 'ArrowDown') {
      e.preventDefault();
      onMove(index, index + 1);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = spec.scenes[index + (e.key === 'ArrowDown' ? 1 : -1)];
      if (next) {
        onSelect(next.id);
        (
          e.currentTarget.parentElement?.children[
            (index + (e.key === 'ArrowDown' ? 1 : -1)) * 2
          ] as HTMLElement | undefined
        )?.focus();
      }
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect(id);
    }
  };

  return (
    <>
      <div className="pane-head">
        <h2>Các cảnh ({spec.scenes.length})</h2>
        <div className="add-stop" ref={menu.ref}>
          <Button
            size="sm"
            variant="primary"
            icon="plus"
            aria-haspopup="menu"
            aria-expanded={menu.open}
            onClick={() => menu.setOpen(!menu.open)}
          >
            Thêm
          </Button>
          {menu.open ? (
            <div className="menu" role="menu" style={{ right: 0, top: 34 }}>
              {SCENE_TYPES.map((t) => {
                const can = canAddSceneType(spec, t.type);
                return (
                  <button
                    key={t.type}
                    role="menuitem"
                    disabled={!can}
                    onClick={() => {
                      menu.setOpen(false);
                      onAdd(t.type, selectedIndex >= 0 ? selectedIndex : spec.scenes.length - 1);
                    }}
                  >
                    <Icon name={SCENE_ICON[t.type]} size={20} />
                    <span>
                      <span className="t">{t.label}</span>
                      <span className="h" style={{ display: 'block' }}>
                        {can ? t.hint : 'Cần tải ảnh lên trước (tab Tài nguyên).'}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      </div>
      <p className="muted small" style={{ padding: '0 14px 4px' }}>
        Kéo thả để đổi thứ tự (hoặc Alt + mũi tên). Cảnh mới được thêm sau cảnh đang chọn.
      </p>
      <ol className="stops" aria-label="Danh sách cảnh">
        {spec.scenes.flatMap((scene, i) => {
          const info = sceneTypeInfo(scene.type);
          const t = scene.transition;
          const items = [];
          if (i > 0) {
            items.push(
              <li key={`${scene.id}-link`} className="stop-link" aria-hidden="true">
                {t && t.type !== 'none'
                  ? `${TRANSITION_LABEL[t.type]} ${formatNumber(t.durationSec, 1)} giây`
                  : 'Cắt thẳng'}
              </li>,
            );
          }
          items.push(
            <li
              key={scene.id}
              className={[
                'stop',
                invalidIds.has(scene.id) ? 'invalid' : '',
                dragFrom === i ? 'dragging' : '',
                drop?.index === i && dragFrom !== i
                  ? drop.after
                    ? 'drop-after'
                    : 'drop-before'
                  : '',
              ]
                .filter(Boolean)
                .join(' ')}
              aria-current={scene.id === selectedId}
              tabIndex={0}
              draggable
              onDragStart={(e) => {
                setDragFrom(i);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', scene.id);
              }}
              onDragOver={(e) => onDragOver(e, i)}
              onDrop={onDrop}
              onDragEnd={() => {
                setDragFrom(null);
                setDrop(null);
              }}
              onClick={() => onSelect(scene.id)}
              onKeyDown={(e) => onKey(e, i, scene.id)}
              aria-label={`Cảnh ${i + 1}: ${info.label}, ${scene.durationSec} giây${invalidIds.has(scene.id) ? ', có lỗi' : ''}`}
            >
              <span className="node">
                <Icon name={SCENE_ICON[scene.type]} size={17} />
              </span>
              <span className="meta">
                <div className="title">
                  {i + 1}. {info.label}
                </div>
                <div className="sub">
                  <span>{formatNumber(scene.durationSec, 1)} giây</span>
                  <span
                    style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                  >
                    {sceneSummary(scene)}
                  </span>
                </div>
              </span>
              <span className="actions" onClick={(e) => e.stopPropagation()}>
                <Button
                  size="sm"
                  variant="ghost"
                  icon="up"
                  aria-label="Chuyển lên"
                  disabled={i === 0}
                  onClick={() => onMove(i, i - 1)}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  icon="down"
                  aria-label="Chuyển xuống"
                  disabled={i === spec.scenes.length - 1}
                  onClick={() => onMove(i, i + 1)}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  icon="copy"
                  aria-label="Nhân đôi cảnh"
                  onClick={() => onDuplicate(scene.id)}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  icon="trash"
                  aria-label="Xoá cảnh"
                  disabled={spec.scenes.length <= 1}
                  onClick={() => {
                    if (
                      window.confirm(
                        `Xoá cảnh ${i + 1} (${info.label})? Có thể hoàn tác bằng Ctrl+Z.`,
                      )
                    )
                      onDelete(scene.id);
                  }}
                />
              </span>
            </li>,
          );
          return items;
        })}
      </ol>
    </>
  );
}
