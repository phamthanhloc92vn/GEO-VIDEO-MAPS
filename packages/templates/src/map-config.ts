/**
 * Basemap configuration in ONE place. To switch provider (MapTiler, self-hosted PMTiles, ...)
 * change these constants, or pass `mapStyleUrl` / `mapAttribution` props down from the composition.
 */
export const DEFAULT_MAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

/** Attribution REQUIRED by OpenFreeMap / OpenMapTiles / OSM; rendered as our own overlay. */
export const DEFAULT_MAP_ATTRIBUTION = '© OpenFreeMap © OpenMapTiles © OpenStreetMap contributors';

/** Max time to wait for map style + tiles of one frame before failing the render loudly. */
export const MAP_RENDER_TIMEOUT_MS = 60_000;
