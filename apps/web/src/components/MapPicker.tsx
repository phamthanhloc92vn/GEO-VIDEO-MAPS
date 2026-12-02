import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { LngLat } from '@geovideo/scene-spec';
import { DEFAULT_MAP_STYLE_URL } from '@geovideo/templates';
import type { ApiClient, GeoPlace } from '../lib/api.js';
import { friendlyError } from '../lib/api.js';
import { formatLngLat, parseLngLat } from '../lib/form-helpers.js';
import { MAP_WORKER_URL } from './mapWorker.js';
import { Banner, Button, Modal, Spinner } from './ui.js';

export interface MapPickerProps {
  title: string;
  initial: LngLat | null;
  api: ApiClient;
  /** Bias for the address search (the project location). */
  near?: LngLat | undefined;
  onPick: (point: LngLat, place?: GeoPlace) => void;
  onClose: () => void;
}

const VIETNAM_CENTER: LngLat = [106.7, 10.8];

/** Click the map (or search an address) to choose a point. MapLibre is loaded only with this chunk. */
export default function MapPicker({ title, initial, api, near, onPick, onClose }: MapPickerProps) {
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const [point, setPoint] = useState<LngLat | null>(initial);
  const [place, setPlace] = useState<GeoPlace | undefined>();
  const [mapError, setMapError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GeoPlace[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [manual, setManual] = useState(initial ? formatLngLat(initial) : '');

  useEffect(() => {
    if (!box.current) return;
    let map: maplibregl.Map;
    try {
      maplibregl.setWorkerUrl(MAP_WORKER_URL);
      map = new maplibregl.Map({
        container: box.current,
        style: DEFAULT_MAP_STYLE_URL,
        center: initial ?? near ?? VIETNAM_CENTER,
        zoom: initial ? 14 : near ? 12 : 5,
        attributionControl: { compact: true },
      });
    } catch (error) {
      setMapError(error instanceof Error ? error.message : String(error));
      return;
    }
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    map.on('click', (e) => {
      const p: LngLat = [
        Math.round(e.lngLat.lng * 1e5) / 1e5,
        Math.round(e.lngLat.lat * 1e5) / 1e5,
      ];
      setPoint(p);
      setPlace(undefined);
      setManual(formatLngLat(p));
    });
    map.on('error', (e) => {
      const msg = (e.error as Error | undefined)?.message;
      if (msg && /style|Failed to fetch|NetworkError/i.test(msg)) {
        setMapError(
          'Không tải được bản đồ nền (cần Internet). Bạn vẫn có thể nhập toạ độ bên dưới.',
        );
      }
    });
    return () => {
      markerRef.current?.remove();
      markerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
    // the map is created once; later changes go through refs
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !point) return;
    if (!markerRef.current) {
      const el = document.createElement('div');
      el.className = 'picker-pin';
      el.style.cssText =
        'width:22px;height:22px;border-radius:50%;background:#F2A93B;border:4px solid #082A4A;box-shadow:0 2px 8px rgba(0,0,0,.4)';
      markerRef.current = new maplibregl.Marker({ element: el }).setLngLat(point).addTo(map);
    } else {
      markerRef.current.setLngLat(point);
    }
  }, [point]);

  async function search(e: FormEvent) {
    e.preventDefault();
    if (query.trim().length < 2) return;
    setSearching(true);
    setSearchError(null);
    try {
      setResults(await api.searchPlaces(query.trim(), near, near ? 50 : undefined));
    } catch (error) {
      setSearchError(friendlyError(error));
      setResults(null);
    } finally {
      setSearching(false);
    }
  }

  function choose(p: GeoPlace) {
    setPoint(p.lngLat);
    setPlace(p);
    setManual(formatLngLat(p.lngLat));
    mapRef.current?.flyTo({ center: p.lngLat, zoom: 16, duration: 900 });
    setResults(null);
  }

  return (
    <Modal
      wide
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Huỷ</Button>
          <Button variant="primary" disabled={!point} onClick={() => point && onPick(point, place)}>
            Dùng vị trí này
          </Button>
        </>
      }
    >
      <div className="stack">
        <form className="row" onSubmit={search} role="search">
          <input
            className="input"
            aria-label="Tìm địa chỉ"
            placeholder="Tìm địa chỉ hoặc tên địa điểm, ví dụ: Vincom Thảo Điền"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Button type="submit" variant="primary" icon="search" loading={searching}>
            Tìm
          </Button>
        </form>
        {searchError ? <Banner kind="error">{searchError}</Banner> : null}
        {results ? (
          results.length === 0 ? (
            <p className="muted">
              Không tìm thấy kết quả. Thử ghi ngắn hơn (chỉ tên địa điểm hoặc tên đường): tên
              phường, quận có thể đã đổi sau sáp nhập. Hoặc bấm thẳng lên bản đồ.
            </p>
          ) : (
            <ul className="search-results">
              {results.map((r, i) => (
                <li key={`${r.lngLat.join(',')}-${i}`}>
                  <button type="button" onClick={() => choose(r)}>
                    {r.displayName || formatLngLat(r.lngLat)}
                  </button>
                </li>
              ))}
            </ul>
          )
        ) : null}
        {mapError ? <Banner kind="warn">{mapError}</Banner> : null}
        <div className="picker-map" ref={box} role="application" aria-label="Bản đồ chọn vị trí">
          {!mapRef.current && !mapError ? (
            <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}>
              <Spinner label="Đang tải bản đồ..." />
            </div>
          ) : null}
        </div>
        <div className="row wrap">
          <span className="muted small">
            Bấm lên bản đồ để đặt điểm, hoặc nhập toạ độ (kinh độ, vĩ độ):
          </span>
          <input
            className="input"
            style={{ width: 220 }}
            aria-label="Toạ độ"
            value={manual}
            onChange={(e) => {
              setManual(e.target.value);
              const p = parseLngLat(e.target.value);
              if (p) {
                setPoint(p);
                setPlace(undefined);
                mapRef.current?.jumpTo({ center: p });
              }
            }}
          />
        </div>
      </div>
    </Modal>
  );
}
