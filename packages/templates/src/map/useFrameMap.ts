import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { cancelRender, continueRender, delayRender } from 'remotion';
import type { CameraState } from '@geovideo/geo';
import { MAP_RENDER_TIMEOUT_MS } from '../map-config.js';

/** Resolves on the next `idle` event (all tiles loaded, nothing left to draw). */
export function waitForIdle(map: MapLibreMap): Promise<void> {
  return new Promise((resolve) => {
    map.once('idle', () => resolve());
    // Guarantees at least one render pass, so `idle` fires even if nothing changed.
    map.triggerRepaint();
  });
}

export interface UseFrameMapOptions {
  /** Name used in warnings. */
  name: string;
  frame: number;
  styleUrl: string;
  /** URL of the MapLibre v6 worker file served by the host (see SceneProps.mapWorkerUrl). */
  mapWorkerUrl?: string | undefined;
  projection: 'globe' | 'mercator';
  /** Camera of the CURRENT frame (used to create the map in the right place). */
  camera: CameraState;
  /** Runs once after the style loaded, before the first frame: add sources / layers here. */
  onStyleReady?: (map: MapLibreMap) => void;
  /**
   * Runs for every frame BEFORE waiting for idle: set the camera (`jumpTo`) and update
   * sources / paint properties. Must be a pure function of the current frame's data.
   */
  apply: (map: MapLibreMap) => void;
  /** Runs once the map is idle for the frame: place DOM overlays with `map.project`. */
  onIdle?: (map: MapLibreMap) => void;
}

export interface UseFrameMapResult {
  containerRef: RefObject<HTMLDivElement | null>;
  ready: boolean;
}

/**
 * MapLibre inside Remotion. The map is created once (`delayRender` until its first `idle`), then
 * for every frame: `apply` (camera + data) -> wait for `idle` (per-frame `delayRender`) -> `onIdle`.
 * Nothing animates on its own (`fadeDuration: 0`, `interactive: false`); a stuck frame fails the
 * render after MAP_RENDER_TIMEOUT_MS instead of hanging.
 */
export function useFrameMap(options: UseFrameMapOptions): UseFrameMapResult {
  const { name, frame, styleUrl, mapWorkerUrl, projection } = options;
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const [ready, setReady] = useState(false);
  const [initHandle] = useState(() =>
    delayRender('Loading MapLibre map (style + first tiles)', {
      timeoutInMilliseconds: MAP_RENDER_TIMEOUT_MS,
    }),
  );

  // Latest callbacks / camera, read from effects without re-running them.
  const optionsRef = useRef(options);
  optionsRef.current = options;

  // Create the map once.
  useEffect(() => {
    let disposed = false;
    let map: MapLibreMap | undefined;

    const init = async () => {
      const { Map: MapCtor, setWorkerUrl } = await import('maplibre-gl');
      // MapLibre v6 loads its worker from a separate file the host must serve (see SceneProps).
      if (mapWorkerUrl) setWorkerUrl(mapWorkerUrl);
      const container = containerRef.current;
      if (disposed || !container) return;
      const c = optionsRef.current.camera;
      map = new MapCtor({
        container,
        style: styleUrl,
        center: c.center,
        zoom: c.zoom,
        bearing: c.bearing,
        pitch: c.pitch,
        maxPitch: 85,
        maxZoom: 22,
        interactive: false,
        attributionControl: false,
        fadeDuration: 0,
        canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true },
      });
      map.on('style.load', () => map?.setProjection({ type: projection }));
      map.on('error', (e) => {
        console.warn(`[${name}] map error:`, e.error?.message ?? e);
      });
      await new Promise<void>((resolve, reject) => {
        map?.once('load', () => resolve());
        map?.once('error', (e) => {
          if (!map?.loaded())
            reject(new Error(`Map style failed to load (${styleUrl}): ${e.error?.message}`));
        });
      });
      if (disposed) return;
      optionsRef.current.onStyleReady?.(map);
      optionsRef.current.apply(map);
      mapRef.current = map;
      await waitForIdle(map);
      if (disposed) return;
      optionsRef.current.onIdle?.(map);
      setReady(true);
      continueRender(initHandle);
    };

    init().catch((err) => cancelRender(err));

    return () => {
      disposed = true;
      mapRef.current = null;
      map?.remove();
    };
  }, [styleUrl, mapWorkerUrl, projection]);

  // Every frame: update camera + data, then hold the render until the map is idle.
  useLayoutEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const handle = delayRender(`Rendering map for frame ${frame}`, {
      timeoutInMilliseconds: MAP_RENDER_TIMEOUT_MS,
    });
    optionsRef.current.apply(map);
    waitForIdle(map)
      .then(() => {
        optionsRef.current.onIdle?.(map);
        continueRender(handle);
      })
      .catch((err) => cancelRender(err));
  }, [frame, ready]);

  return { containerRef, ready };
}
