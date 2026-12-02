import { DEFAULT_MAP_ATTRIBUTION } from '../map-config.js';

/** Required attribution (OpenFreeMap / OpenMapTiles / OSM), drawn by us instead of the map. */
export function MapAttribution({ unit, fontFamily }: { unit: number; fontFamily: string }) {
  return (
    <div
      style={{
        position: 'absolute',
        right: 16 * unit,
        bottom: 12 * unit,
        background: 'rgba(255,255,255,0.8)',
        color: '#222',
        fontFamily,
        fontSize: Math.max(12, 16 * unit),
        padding: `${3 * unit}px ${10 * unit}px`,
        borderRadius: 6 * unit,
      }}
    >
      {DEFAULT_MAP_ATTRIBUTION}
    </div>
  );
}
