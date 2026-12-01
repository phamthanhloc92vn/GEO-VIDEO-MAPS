import type { LngLat } from '@geovideo/scene-spec';

/** A 2D point in pixels (x right, y down). */
export interface Point {
  x: number;
  y: number;
}

/** Viewport size in CSS pixels. */
export interface Viewport {
  width: number;
  height: number;
}

/** Geographic bounding box in degrees. `west <= east`, no antimeridian crossing. */
export interface BBox {
  west: number;
  south: number;
  east: number;
  north: number;
}

/** Full camera state sampled from a camera path. */
export interface CameraState {
  center: LngLat;
  zoom: number;
  /** Degrees, -180..180, clockwise from north. */
  bearing: number;
  /** Degrees, 0..85. */
  pitch: number;
}

/** Center + zoom pair (the part of the camera that flyTo interpolates). */
export interface CenterZoom {
  center: LngLat;
  zoom: number;
}

/** Default tile size (MapLibre uses 512px tiles). */
export const DEFAULT_TILE_SIZE = 512;
