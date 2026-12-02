import { useRef } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { getGlobeCamera, getPinStartFrame } from '../globe-camera.js';
import { DEFAULT_MAP_STYLE_URL } from '../map-config.js';
import { MapAttribution } from '../map/MapAttribution.js';
import { MapPin } from '../map/MapPin.js';
import { useFrameMap } from '../map/useFrameMap.js';
import { useTheme } from '../theme.js';
import type { SceneComponent } from './types.js';

/**
 * Real `globe_zoom_in` scene: MapLibre GL JS (globe projection) driven purely by the current frame
 * (see `useFrameMap` for the per-frame idle handshake).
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

  const pinRef = useRef<HTMLDivElement>(null);
  const camera = getGlobeCamera(scene, frame, durationInFrames, width);
  const targetRef = useRef(scene.target);
  targetRef.current = scene.target;
  const cameraRef = useRef(camera);
  cameraRef.current = camera;

  const { containerRef } = useFrameMap({
    name: 'GlobeZoomInScene',
    frame,
    styleUrl,
    mapWorkerUrl,
    projection: 'globe',
    camera,
    apply: (map: MapLibreMap) => {
      const c = cameraRef.current;
      map.jumpTo({ center: c.center, zoom: c.zoom, bearing: c.bearing, pitch: c.pitch });
    },
    // Moves the pin wrapper (outside React's style props) to the projected target position.
    onIdle: (map: MapLibreMap) => {
      const el = pinRef.current;
      if (!el) return;
      const p = map.project(targetRef.current);
      el.style.transform = `translate(${p.x.toFixed(2)}px, ${p.y.toFixed(2)}px)`;
    },
  });

  // Pin + label overlay (DOM), appears during the last ~25% of the scene.
  const unit = Math.min(width, height) / 1080;
  const pinStart = getPinStartFrame(durationInFrames);
  const pinSpring = spring({
    frame: frame - pinStart,
    fps,
    config: { damping: 11, stiffness: 140, mass: 0.8 },
  });
  const labelIn = interpolate(frame, [pinStart + 8, pinStart + 22], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const pulse = ((frame - pinStart) % (fps * 1.5)) / (fps * 1.5);

  return (
    <AbsoluteFill style={{ backgroundColor: '#06121f' }}>
      <div
        ref={containerRef}
        style={{ position: 'absolute', left: 0, top: 0, width, height, overflow: 'hidden' }}
      />
      <MapPin
        wrapperRef={pinRef}
        initialX={width / 2}
        initialY={height / 2}
        unit={unit}
        primary={theme.primary}
        secondary={theme.secondary}
        fontFamily={theme.fontFamily}
        label={scene.label ?? spec.project.name}
        visible={frame >= pinStart}
        pinSpring={pinSpring}
        labelIn={labelIn}
        pulse={pulse}
      />
      <MapAttribution unit={unit} fontFamily={theme.fontFamily} />
    </AbsoluteFill>
  );
};
