import type { VideoSpec } from '@geovideo/scene-spec';
import type { AssetView } from '../lib/api.js';
import { assetDisplayUrl, KIND_LABEL } from '../lib/assets.js';
import { Icon } from './icons.js';
import { Button, Modal } from './ui.js';

type Kind = VideoSpec['assets'][number]['kind'];

/** Pick one asset of the given kinds from the video's assets. */
export function AssetPicker({
  spec,
  uploaded,
  kinds,
  title,
  selected,
  onPick,
  onClose,
  onOpenAssets,
}: {
  spec: VideoSpec;
  uploaded: readonly AssetView[];
  kinds: readonly Kind[];
  title: string;
  selected?: string | undefined;
  onPick: (id: string) => void;
  onClose: () => void;
  onOpenAssets: () => void;
}) {
  const list = spec.assets.filter((a) => kinds.includes(a.kind));
  return (
    <Modal title={title} onClose={onClose} footer={<Button onClick={onClose}>Đóng</Button>}>
      {list.length === 0 ? (
        <div className="stack">
          <p>Video chưa có {kinds.map((k) => KIND_LABEL[k].toLowerCase()).join(' / ')} nào.</p>
          <div>
            <Button
              variant="primary"
              icon="upload"
              onClick={() => {
                onClose();
                onOpenAssets();
              }}
            >
              Tải lên ở tab Tài nguyên
            </Button>
          </div>
        </div>
      ) : (
        <div className="asset-grid">
          {list.map((a) => {
            const url = assetDisplayUrl(a, uploaded);
            return (
              <button
                type="button"
                className="asset"
                key={a.id}
                aria-pressed={a.id === selected}
                onClick={() => onPick(a.id)}
              >
                <span
                  className="thumb"
                  style={
                    url && a.kind !== 'audio' ? { backgroundImage: `url("${url}")` } : undefined
                  }
                >
                  {a.kind === 'audio' ? (
                    <Icon name="music" size={26} />
                  ) : !url ? (
                    <Icon name="image" size={26} />
                  ) : null}
                </span>
                <span className="cap">
                  <span className="n" style={{ display: 'block' }}>
                    {a.alt ?? a.id}
                  </span>
                  <span className="muted">{KIND_LABEL[a.kind]}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </Modal>
  );
}
