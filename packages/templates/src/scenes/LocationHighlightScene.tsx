import { useRef } from 'react';
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { circlePolygon, destinationPoint } from '@geovideo/geo';
import {
  formatRadiusLabel,
  getIntroProgress,
  getLabelBearing,
  getLocationCamera,
  getLocationPinStartFrame,
  getLocationTimeline,
  getRingStates,
  getSortedRadiiKm,
} from '../location-camera.js';
import { DEFAULT_MAP_STYLE_URL } from '../map-config.js';
import { MapAttribution } from '../map/MapAttribution.js';
import { MapPin } from '../map/MapPin.js';
import { useFrameMap } from '../map/useFrameMap.js';
import { useTheme } from '../theme.js';
import type { SceneComponent } from './types.js';

const RINGS_SOURCE = 'loc-rings';
const BOUNDARY_SOURCE = 'loc-boundary';
const EMPTY_RINGS = { type: 'FeatureCollection', features: [] } as const;
const MIN_RING_KM = 0.005;

/**
 * Real `location_highlight` scene: pitched mercator map slowly orbiting the project, a pin with its
 * label dropping in, the optional project boundary fading in, then expanding radius rings
 * (1 / 3 / 5 km ...) while the camera zooms out to keep the growing ring in frame.
 * All logic that depends only on the frame lives in `location-camera.ts` (unit-tested).
 */
export const LocationHighlightScene: SceneComponent<'location_highlight'> = ({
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
  const unit = Math.min(width, height) / 1080;

  const radii = getSortedRadiiKm(scene);
  const timeline = getLocationTimeline(durationInFrames, radii.length);
  const camera = getLocationCamera(scene, frame, durationInFrames, width, height);
  const rings = getRingStates(scene, frame, durationInFrames);
  const intro = getIntroProgress(timeline, frame);
  const boundaryOpacity = scene.boundary
    ? interpolate(intro, [0.35, 0.95], [0, 1], {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
      })
    : 0;

  // Everything the imperative map callbacks need, refreshed on every render.
  const frameData = { camera, rings, boundaryOpacity, theme, unit };
  const dataRef = useRef(frameData);
  dataRef.current = frameData;
  const sceneRef = useRef(scene);
  sceneRef.current = scene;

  const pinRef = useRef<HTMLDivElement>(null);
  const chipRefs = useRef<(HTMLDivElement | null)[]>([]);

  const { containerRef } = useFrameMap({
    name: 'LocationHighlightScene',
    frame,
    styleUrl,
    mapWorkerUrl,
    projection: 'mercator',
    camera,
    onStyleReady: (map: MapLibreMap) => {
      const { theme: t, unit: u } = dataRef.current;
      const sc = sceneRef.current;
      map.addSource(RINGS_SOURCE, { type: 'geojson', data: EMPTY_RINGS });
      if (sc.boundary) {
        map.addSource(BOUNDARY_SOURCE, {
          type: 'geojson',
          data: {
            type: 'Feature',
            properties: {},
            geometry: { type: 'Polygon', coordinates: sc.boundary },
          },
        });
        map.addLayer({
          id: 'loc-boundary-fill',
          type: 'fill',
          source: BOUNDARY_SOURCE,
          paint: { 'fill-color': t.primary, 'fill-opacity': 0 },
        });
        map.addLayer({
          id: 'loc-boundary-casing',
          type: 'line',
          source: BOUNDARY_SOURCE,
          layout: { 'line-join': 'round' },
          paint: { 'line-color': '#ffffff', 'line-width': 7 * u, 'line-opacity': 0 },
        });
        map.addLayer({
          id: 'loc-boundary-line',
          type: 'line',
          source: BOUNDARY_SOURCE,
          layout: { 'line-join': 'round' },
          paint: { 'line-color': t.primary, 'line-width': 3.5 * u, 'line-opacity': 0 },
        });
      }
      map.addLayer({
        id: 'loc-rings-fill',
        type: 'fill',
        source: RINGS_SOURCE,
        paint: { 'fill-color': t.secondary, 'fill-opacity': 0.1 },
      });
      map.addLayer({
        id: 'loc-rings-casing',
        type: 'line',
        source: RINGS_SOURCE,
        paint: { 'line-color': '#ffffff', 'line-width': 8 * u, 'line-opacity': 0.75 },
      });
      map.addLayer({
        id: 'loc-rings-line',
        type: 'line',
        source: RINGS_SOURCE,
        paint: { 'line-color': t.secondary, 'line-width': 4 * u },
      });
    },
    apply: (map: MapLibreMap) => {
      const { camera: c, rings: rs, boundaryOpacity: bo } = dataRef.current;
      const sc = sceneRef.current;
      map.jumpTo({ center: c.center, zoom: c.zoom, bearing: c.bearing, pitch: c.pitch });
      const features = rs
        .filter((r) => r.radiusKm > MIN_RING_KM)
        .map((r) => ({
          type: 'Feature' as const,
          properties: { radiusKm: r.targetKm },
          geometry: {
            type: 'Polygon' as const,
            coordinates: [circlePolygon(sc.center, r.radiusKm, 128)],
          },
        }));
      (map.getSource(RINGS_SOURCE) as GeoJSONSource | undefined)?.setData({
        type: 'FeatureCollection',
        features,
      });
      if (sc.boundary) {
        map.setPaintProperty('loc-boundary-fill', 'fill-opacity', 0.28 * bo);
        map.setPaintProperty('loc-boundary-casing', 'line-opacity', 0.85 * bo);
        map.setPaintProperty('loc-boundary-line', 'line-opacity', bo);
      }
    },
    // DOM overlays (outside React's style props): pin and ring chips at their projected spots.
    onIdle: (map: MapLibreMap) => {
      const { camera: c, rings: rs } = dataRef.current;
      const sc = sceneRef.current;
      const pin = pinRef.current;
      if (pin) {
        const p = map.project(sc.center);
        pin.style.transform = `translate(${p.x.toFixed(2)}px, ${p.y.toFixed(2)}px)`;
      }
      rs.forEach((r, i) => {
        const el = chipRefs.current[i];
        if (!el) return;
        const p = map.project(
          destinationPoint(
            sc.center,
            Math.max(r.radiusKm, MIN_RING_KM),
            getLabelBearing(c.bearing),
          ),
        );
        el.style.transform = `translate(${p.x.toFixed(2)}px, ${p.y.toFixed(2)}px)`;
      });
    },
  });

  // Pin drop (intro), same spring style as the globe scene.
  const pinStart = getLocationPinStartFrame(timeline);
  const pinSpring = spring({
    frame: frame - pinStart,
    fps,
    config: { damping: 11, stiffness: 140, mass: 0.8 },
  });
  const labelIn = interpolate(frame, [pinStart + 8, pinStart + 22], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const pulse = (Math.max(0, frame - pinStart) % (fps * 1.5)) / (fps * 1.5);

  return (
    <AbsoluteFill style={{ backgroundColor: '#06121f' }}>
      <div
        ref={containerRef}
        style={{ position: 'absolute', left: 0, top: 0, width, height, overflow: 'hidden' }}
      />
      {/* subtle vignette for readability */}
      <AbsoluteFill
        style={{
          pointerEvents: 'none',
          background:
            'radial-gradient(ellipse at 50% 50%, rgba(6,18,31,0) 58%, rgba(6,18,31,0.38) 100%)',
        }}
      />

      {rings.map((r, i) => (
        <div
          key={r.targetKm}
          ref={(el) => {
            chipRefs.current[i] = el;
          }}
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            width: 0,
            height: 0,
            transform: `translate(${width / 2}px, ${height / 2}px)`,
            opacity: r.labelOpacity,
          }}
        >
          <div
            style={{
              transform: `translate(-50%, -50%) scale(${0.85 + 0.15 * r.labelOpacity})`,
              width: 'max-content',
              whiteSpace: 'nowrap',
              background: '#ffffff',
              color: theme.primary,
              fontFamily: theme.fontFamily,
              fontWeight: 700,
              fontSize: 30 * unit,
              padding: `${6 * unit}px ${18 * unit}px`,
              borderRadius: 999,
              border: `${3 * unit}px solid ${theme.secondary}`,
              boxShadow: '0 4px 14px rgba(0,0,0,0.35)',
            }}
          >
            {formatRadiusLabel(r.targetKm)}
          </div>
        </div>
      ))}

      <MapPin
        wrapperRef={pinRef}
        initialX={width / 2}
        initialY={height / 2}
        unit={unit}
        primary={theme.primary}
        secondary={theme.secondary}
        fontFamily={theme.fontFamily}
        label={scene.pinLabel ?? spec.project.name}
        visible={frame >= pinStart}
        pinSpring={pinSpring}
        labelIn={labelIn}
        pulse={pulse}
      />
      <MapAttribution unit={unit} fontFamily={theme.fontFamily} />
    </AbsoluteFill>
  );
};
