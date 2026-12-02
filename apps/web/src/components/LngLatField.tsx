import { lazy, Suspense, useState } from 'react';
import type { ReactNode } from 'react';
import type { LngLat } from '@geovideo/scene-spec';
import type { GeoPlace } from '../lib/api.js';
import { formatLngLat } from '../lib/form-helpers.js';
import { useAuth } from '../state/auth.js';
import { Icon } from './icons.js';
import { Button, Field, Spinner } from './ui.js';

const MapPicker = lazy(() => import('./MapPicker.js'));

/** Shows a coordinate and opens the map picker (search an address or click the map) to change it. */
export function LngLatField({
  label,
  value,
  onChange,
  near,
  error,
  hint,
}: {
  label: ReactNode;
  value: LngLat;
  onChange: (point: LngLat, place?: GeoPlace) => void;
  near?: LngLat | undefined;
  error?: ReactNode;
  hint?: ReactNode;
}) {
  const { api } = useAuth();
  const [open, setOpen] = useState(false);
  return (
    <Field label={label} error={error} hint={hint}>
      <div className="ll">
        <span className="coords mono">
          <Icon name="pin" size={14} /> {formatLngLat(value)}
        </span>
        <Button size="sm" onClick={() => setOpen(true)} disabled={!api}>
          Chọn trên bản đồ
        </Button>
      </div>
      {open && api ? (
        <Suspense fallback={<Spinner label="Đang tải bản đồ..." />}>
          <MapPicker
            title={typeof label === 'string' ? label : 'Chọn vị trí'}
            initial={value}
            api={api}
            near={near}
            onClose={() => setOpen(false)}
            onPick={(p, place) => {
              setOpen(false);
              onChange(p, place);
            }}
          />
        </Suspense>
      ) : null}
    </Field>
  );
}
