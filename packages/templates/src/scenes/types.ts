import type { ComponentType } from 'react';
import type { SceneOf, SceneType, VideoSpec } from '@geovideo/scene-spec';

export interface SceneProps<T extends SceneType = SceneType> {
  scene: SceneOf<T>;
  spec: VideoSpec;
  /** Frames this scene is on screen (including overlap with neighbours). */
  durationInFrames: number;
  /** Optional override of the basemap style URL (map scenes). */
  mapStyleUrl?: string;
  /**
   * URL of `maplibre-gl/dist/maplibre-gl-worker.mjs` as served by the host app. MapLibre v6 ships
   * its worker as a separate file that bundlers (Remotion's webpack) do not emit, so the host must
   * serve it (e.g. Remotion `staticFile('maplibre-gl-worker.mjs')`).
   */
  mapWorkerUrl?: string;
}

export type SceneComponent<T extends SceneType = SceneType> = ComponentType<SceneProps<T>>;
