import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import {
  AbsoluteFill,
  cancelRender,
  continueRender,
  delayRender,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { getGlobeCamera, getPinStartFrame } from '../globe-camera.js';
import {
  DEFAULT_MAP_ATTRIBUTION,
  DEFAULT_MAP_STYLE_URL,
  MAP_RENDER_TIMEOUT_MS,
} from '../map-config.js';
import { useTheme } from '../theme.js';
import type { SceneComponent } from './types.js';

/** Resolves on the next `idle` event (all tiles loaded, nothing left to draw). */
function waitForIdle(map: MapLibreMap): Promise<void> {
  return new Promise((resolve) => {
    map.once('idle', () => resolve());
    // Guarantees at least one render pass, so `idle` fires even if the camera did not change.
    map.triggerRepaint();
  });
}

/**
 * Real `globe_zoom_in` scene: MapLibre GL JS (globe projection) driven purely by the current frame.
 * Nothing animates on its own (`fadeDuration: 0`, `jumpTo` only); every frame waits for `idle`
 * through `delayRender`, which fails the render after MAP_RENDER_TIMEOUT_MS instead of hanging.
 */
export const GlobeZoomInScene: SceneComponent<'globe_zoom_in'> = ({
  scene,
  spec,
  durationInFrames,
  mapStyleUrl,
  mapWorkerUrl,
}) => {
  const frame = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const theme = useTheme(spec);
  const styleUrl = mapStyleUrl ?? DEFAULT_MAP_STYLE_URL;

  const containerRef = useRef<HTMLDivElement>(null);
  const pinRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const [ready, setReady] = useState(false);
  const [initHandle] = useState(() =>
    delayRender('Loading MapLibre map (style + first tiles)', {
      timeoutInMilliseconds: MAP_RENDER_TIMEOUT_MS,
    }),
  );

  const camera = getGlobeCamera(scene, frame, durationInFrames, width);
  const cameraRef = useRef(camera);
  cameraRef.current = camera;

  const targetRef = useRef(scene.target);
  targetRef.current = scene.target;

  /** Moves the pin wrapper (outside React's style props) to the projected target position. */
  const placePin = (map: MapLibreMap) => {
    const el = pinRef.current;
    if (!el) return;
    const p = map.project(targetRef.current);
    el.style.transform = `translate(${p.x.toFixed(2)}px, ${p.y.toFixed(2)}px)`;
  };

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
      const c = cameraRef.current;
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
      map.on('style.load', () => map?.setProjection({ type: 'globe' }));
      map.on('error', (e) => {
        console.warn('[GlobeZoomInScene] map error:', e.error?.message ?? e);
      });
      await new Promise<void>((resolve, reject) => {
        map?.once('load', () => resolve());
        map?.once('error', (e) => {
          if (!map?.loaded())
            reject(new Error(`Map style failed to load (${styleUrl}): ${e.error?.message}`));
        });
      });
      if (disposed) return;
      mapRef.current = map;
      await waitForIdle(map);
      if (disposed) return;
      placePin(map);
      setReady(true);
      continueRender(initHandle);
    };

    init().catch((err) => cancelRender(err));

    return () => {
      disposed = true;
      mapRef.current = null;
      map?.remove();
    };
  }, [styleUrl, mapWorkerUrl]);

  // Every frame: jump the camera, then hold the render until the map is idle.
  useLayoutEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const handle = delayRender(`Rendering map for frame ${frame}`, {
      timeoutInMilliseconds: MAP_RENDER_TIMEOUT_MS,
    });
    const c = cameraRef.current;
    map.jumpTo({ center: c.center, zoom: c.zoom, bearing: c.bearing, pitch: c.pitch });
    waitForIdle(map)
      .then(() => {
        placePin(map);
        continueRender(handle);
      })
      .catch((err) => cancelRender(err));
  }, [frame, ready]);

  // Pin + label overlay (DOM), appears during the last ~25% of the scene.
  const unit = Math.min(width, height) / 1080;
  const pinStart = getPinStartFrame(durationInFrames);
  const pinSpring = spring({
    frame: frame - pinStart,
    fps,
    config: { damping: 11, stiffness: 140, mass: 0.8 },
  });
  const pinVisible = frame >= pinStart;
  const labelIn = interpolate(frame, [pinStart + 8, pinStart + 22], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const pulse = ((frame - pinStart) % (fps * 1.5)) / (fps * 1.5);
  const pinH = 96 * unit;
  const pinW = 66 * unit;
  const label = scene.label ?? spec.project.name;

  return (
    <AbsoluteFill style={{ backgroundColor: '#06121f' }}>
      <div
        ref={containerRef}
        style={{ position: 'absolute', left: 0, top: 0, width, height, overflow: 'hidden' }}
      />

      <div
        ref={pinRef}
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: 0,
          height: 0,
          transform: `translate(${width / 2}px, ${height / 2}px)`,
          opacity: pinVisible ? 1 : 0,
        }}
      >
        {/* pulse ring on the ground */}
        <div
          style={{
            position: 'absolute',
            left: -60 * unit,
            top: -22 * unit,
            width: 120 * unit,
            height: 44 * unit,
            borderRadius: '50%',
            border: `${4 * unit}px solid ${theme.secondary}`,
            opacity: pinVisible ? (1 - pulse) * 0.8 : 0,
            transform: `scale(${0.3 + pulse * 0.9})`,
          }}
        />
        {/* pin (tip sits exactly on the target) */}
        <svg
          width={pinW}
          height={pinH}
          viewBox="0 0 66 96"
          style={{
            position: 'absolute',
            left: -pinW / 2,
            top: -pinH,
            transformOrigin: '50% 100%',
            transform: `translateY(${(1 - pinSpring) * -120 * unit}px) scale(${0.4 + 0.6 * pinSpring})`,
            filter: 'drop-shadow(0 6px 8px rgba(0,0,0,0.45))',
          }}
        >
          <path
            d="M33 94 C33 94 4 56 4 33 A29 29 0 1 1 62 33 C62 56 33 94 33 94 Z"
            fill={theme.secondary}
            stroke="#ffffff"
            strokeWidth="4"
          />
          <circle cx="33" cy="33" r="12" fill={theme.primary} />
        </svg>
        {/* label */}
        <div
          style={{
            position: 'absolute',
            left: 0,
            top: -pinH - 22 * unit,
            transform: `translate(-50%, -100%) translateY(${(1 - labelIn) * 20 * unit}px)`,
            opacity: labelIn,
            whiteSpace: 'nowrap',
            background: theme.primary,
            color: '#fff',
            fontFamily: theme.fontFamily,
            fontWeight: 700,
            fontSize: 40 * unit,
            padding: `${12 * unit}px ${30 * unit}px`,
            borderRadius: 16 * unit,
            borderBottom: `${6 * unit}px solid ${theme.secondary}`,
            boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
          }}
        >
          {label}
        </div>
      </div>

      {/* Required attribution (OpenFreeMap / OpenMapTiles / OSM), drawn by us instead of the map. */}
      <div
        style={{
          position: 'absolute',
          right: 16 * unit,
          bottom: 12 * unit,
          background: 'rgba(255,255,255,0.8)',
          color: '#222',
          fontFamily: theme.fontFamily,
          fontSize: Math.max(12, 16 * unit),
          padding: `${3 * unit}px ${10 * unit}px`,
          borderRadius: 6 * unit,
        }}
      >
        {DEFAULT_MAP_ATTRIBUTION}
      </div>
    </AbsoluteFill>
  );
};
