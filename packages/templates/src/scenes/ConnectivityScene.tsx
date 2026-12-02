import { useMemo, useRef } from 'react';
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import {
  formatTravelLabel,
  getChipOpacity,
  getConnectivityCamera,
  getConnectivityPinStartFrame,
  getConnectivityPlan,
  getConnectivityTimeline,
  getDrawnRoute,
  getHeadOpacity,
  getHeadPosition,
  getMarkerStartFrame,
  getRouteProgress,
} from '../connectivity-camera.js';
import { layoutChips } from '../connectivity-layout.js';
import type { Box, ChipSide } from '../connectivity-layout.js';
import { DEFAULT_MAP_STYLE_URL } from '../map-config.js';
import { CategoryIcon } from '../map/CategoryIcon.js';
import { MapAttribution } from '../map/MapAttribution.js';
import { MapPin } from '../map/MapPin.js';
import { useFrameMap } from '../map/useFrameMap.js';
import { useTheme } from '../theme.js';
import type { SceneComponent } from './types.js';

const ROUTES_SOURCE = 'conn-routes';
const HEADS_SOURCE = 'conn-heads';
const EMPTY = { type: 'FeatureCollection', features: [] } as const;

/** Marker badge diameter and the clearance between its center and the chip (design px at 1080). */
const MARKER_SIZE = 58;
const CHIP_GAP = MARKER_SIZE / 2 + 12;

/**
 * Real `connectivity` scene: pitched mercator map, the project pin, then the routes to every
 * destination are drawn one after another (nearest first) with a moving head dot; each arrival
 * pops a category badge and fades in a chip with the name and travel time. The camera zooms out
 * and re-centers to keep everything revealed so far in view.
 * All logic that depends only on the frame lives in `connectivity-camera.ts` (unit-tested);
 * chip placement is the pure `layoutChips`.
 */
export const ConnectivityScene: SceneComponent<'connectivity'> = ({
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

  const plan = useMemo(() => getConnectivityPlan(scene), [scene]);
  const timeline = getConnectivityTimeline(durationInFrames, plan.length);
  const camera = getConnectivityCamera(scene, frame, durationInFrames, width, height);
  const progress = plan.map((_, i) => getRouteProgress(timeline, i, frame));
  const projectName = spec.project.name;

  // Everything the imperative map callbacks need, refreshed on every render.
  const frameData = { camera, progress, timeline, theme, unit, frame };
  const dataRef = useRef(frameData);
  dataRef.current = frameData;
  const planRef = useRef(plan);
  planRef.current = plan;
  const sceneRef = useRef(scene);
  sceneRef.current = scene;

  const pinRef = useRef<HTMLDivElement>(null);
  const markerRefs = useRef<(HTMLDivElement | null)[]>([]);
  const chipRefs = useRef<(HTMLDivElement | null)[]>([]);

  const { containerRef } = useFrameMap({
    name: 'ConnectivityScene',
    frame,
    styleUrl,
    mapWorkerUrl,
    projection: 'mercator',
    camera,
    onStyleReady: (map: MapLibreMap) => {
      const { theme: t, unit: u } = dataRef.current;
      map.addSource(ROUTES_SOURCE, { type: 'geojson', data: EMPTY });
      map.addSource(HEADS_SOURCE, { type: 'geojson', data: EMPTY });
      map.addLayer({
        id: 'conn-routes-casing',
        type: 'line',
        source: ROUTES_SOURCE,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#ffffff', 'line-width': 12 * u, 'line-opacity': 0.95 },
      });
      map.addLayer({
        id: 'conn-routes-solid',
        type: 'line',
        source: ROUTES_SOURCE,
        filter: ['!=', ['get', 'dashed'], true],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': t.secondary, 'line-width': 7 * u },
      });
      // Walking routes: dotted (round caps turn near-zero dashes into dots).
      map.addLayer({
        id: 'conn-routes-dotted',
        type: 'line',
        source: ROUTES_SOURCE,
        filter: ['==', ['get', 'dashed'], true],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': t.secondary, 'line-width': 7 * u, 'line-dasharray': [0.01, 1.7] },
      });
      map.addLayer({
        id: 'conn-heads-halo',
        type: 'circle',
        source: HEADS_SOURCE,
        paint: {
          'circle-radius': 20 * u,
          'circle-color': t.secondary,
          'circle-opacity': ['*', ['get', 'opacity'], 0.35],
          'circle-pitch-alignment': 'map',
        },
      });
      map.addLayer({
        id: 'conn-heads-dot',
        type: 'circle',
        source: HEADS_SOURCE,
        paint: {
          'circle-radius': 10 * u,
          'circle-color': '#ffffff',
          'circle-stroke-color': t.secondary,
          'circle-stroke-width': 5 * u,
          'circle-opacity': ['get', 'opacity'],
          'circle-stroke-opacity': ['get', 'opacity'],
        },
      });
    },
    apply: (map: MapLibreMap) => {
      const { camera: c, progress: pr, timeline: tl, frame: f } = dataRef.current;
      const items = planRef.current;
      map.jumpTo({ center: c.center, zoom: c.zoom, bearing: c.bearing, pitch: c.pitch });
      const routes = items.flatMap((item, i) => {
        const p = pr[i] ?? 0;
        if (p <= 0) return [];
        return [
          {
            type: 'Feature' as const,
            properties: { dashed: item.destination.mode === 'walk' },
            geometry: { type: 'LineString' as const, coordinates: getDrawnRoute(item, p) },
          },
        ];
      });
      const heads = items.flatMap((item, i) => {
        const opacity = getHeadOpacity(tl, i, f);
        if (opacity <= 0) return [];
        return [
          {
            type: 'Feature' as const,
            properties: { opacity },
            geometry: {
              type: 'Point' as const,
              coordinates: getHeadPosition(item, pr[i] ?? 0),
            },
          },
        ];
      });
      (map.getSource(ROUTES_SOURCE) as GeoJSONSource | undefined)?.setData({
        type: 'FeatureCollection',
        features: routes,
      });
      (map.getSource(HEADS_SOURCE) as GeoJSONSource | undefined)?.setData({
        type: 'FeatureCollection',
        features: heads,
      });
    },
    // DOM overlays (outside React's style props): pin, markers and chips at their projected spots.
    onIdle: (map: MapLibreMap) => {
      const { unit: u } = dataRef.current;
      const items = planRef.current;
      const sc = sceneRef.current;
      const pinPoint = map.project(sc.origin);
      const pin = pinRef.current;
      if (pin)
        pin.style.transform = `translate(${pinPoint.x.toFixed(2)}px, ${pinPoint.y.toFixed(2)}px)`;

      const anchors = items.map((item) => map.project(item.destination.location));
      anchors.forEach((a, i) => {
        const el = markerRefs.current[i];
        if (el) el.style.transform = `translate(${a.x.toFixed(2)}px, ${a.y.toFixed(2)}px)`;
      });

      // Obstacles: every marker (shown or not yet, so chips never have to jump when one pops in)
      // and the origin pin with its name label.
      const half = (MARKER_SIZE / 2 + 6) * u;
      const obstacles: Box[] = anchors.map((a) => ({
        x: a.x - half,
        y: a.y - half,
        w: 2 * half,
        h: 2 * half,
      }));
      // Origin pin: the pin body and, above it, the name label (see MapPin: the label's bottom
      // edge is 118 px above the tip and it is ~78 px tall).
      const labelW = (projectName.length * 22 + 60) * u;
      obstacles.push(
        { x: pinPoint.x - 33 * u, y: pinPoint.y - 96 * u, w: 66 * u, h: 96 * u },
        { x: pinPoint.x - labelW / 2, y: pinPoint.y - 196 * u, w: labelW, h: 78 * u },
      );

      const bounds: Box = {
        x: 36 * u,
        y: 36 * u,
        w: Math.max(1, width - 72 * u),
        // leave room at the bottom for the attribution overlay
        h: Math.max(1, height - 36 * u - 64 * u),
      };
      const requests = items.map((item, i) => {
        const el = chipRefs.current[i];
        const a = anchors[i] as { x: number; y: number };
        const preferred: ChipSide = item.destination.location[0] >= sc.origin[0] ? 'right' : 'left';
        return {
          anchor: { x: a.x, y: a.y },
          size: { w: el?.offsetWidth ?? 0, h: el?.offsetHeight ?? 0 },
          preferred,
        };
      });
      const placed = layoutChips(requests, obstacles, bounds, CHIP_GAP * u);
      placed.forEach((p, i) => {
        const el = chipRefs.current[i];
        if (el) {
          el.style.transform = `translate(${p.box.x.toFixed(2)}px, ${p.box.y.toFixed(2)}px)`;
          el.dataset['side'] = p.side;
        }
      });
    },
  });

  // Origin pin drop (intro), same spring style as the other scenes.
  const pinStart = getConnectivityPinStartFrame(timeline);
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

      {plan.map((item, i) => {
        const markerStart = getMarkerStartFrame(timeline, i);
        const pop = spring({
          frame: frame - markerStart,
          fps,
          config: { damping: 10, stiffness: 190, mass: 0.7 },
        });
        const shown = frame >= markerStart;
        const chipOpacity = getChipOpacity(timeline, i, frame);
        const slide = (1 - chipOpacity) * 14 * unit;
        const outward = item.destination.location[0] >= scene.origin[0] ? 1 : -1;
        const size = MARKER_SIZE * unit;
        return (
          <div key={`${item.sourceIndex}-${item.destination.name}`}>
            {/* marker badge, centered on the destination */}
            <div
              ref={(el) => {
                markerRefs.current[i] = el;
              }}
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                width: 0,
                height: 0,
                transform: `translate(${width / 2}px, ${height / 2}px)`,
                opacity: shown ? 1 : 0,
              }}
            >
              <div
                style={{
                  position: 'absolute',
                  left: -size / 2,
                  top: -size / 2,
                  width: size,
                  height: size,
                  borderRadius: '50%',
                  background: theme.primary,
                  border: `${4 * unit}px solid #ffffff`,
                  boxShadow: '0 6px 16px rgba(0,0,0,0.45)',
                  boxSizing: 'border-box',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  transform: `scale(${Math.max(0, pop)})`,
                }}
              >
                <CategoryIcon category={item.destination.category} size={size * 0.52} />
              </div>
            </div>
            {/* info chip (position is set in onIdle; this wrapper is measured for its size) */}
            <div
              ref={(el) => {
                chipRefs.current[i] = el;
              }}
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                width: 'max-content',
                transform: `translate(${width / 2}px, ${height / 2}px)`,
                opacity: chipOpacity,
                visibility: chipOpacity > 0 ? 'visible' : 'hidden',
              }}
            >
              <div
                style={{
                  transform: `translateX(${slide * outward}px)`,
                  whiteSpace: 'nowrap',
                  background: '#ffffff',
                  fontFamily: theme.fontFamily,
                  padding: `${10 * unit}px ${22 * unit}px ${10 * unit}px ${18 * unit}px`,
                  borderRadius: 16 * unit,
                  borderLeft: `${8 * unit}px solid ${theme.secondary}`,
                  boxShadow: '0 6px 20px rgba(0,0,0,0.38)',
                }}
              >
                <div
                  style={{
                    color: theme.primary,
                    fontWeight: 800,
                    fontSize: 30 * unit,
                    lineHeight: 1.25,
                  }}
                >
                  {item.destination.name}
                </div>
                <div
                  style={{
                    color: '#475467',
                    fontWeight: 600,
                    fontSize: 25 * unit,
                    lineHeight: 1.3,
                  }}
                >
                  {formatTravelLabel(scene.origin, item.destination)}
                </div>
              </div>
            </div>
          </div>
        );
      })}

      <MapPin
        wrapperRef={pinRef}
        initialX={width / 2}
        initialY={height / 2}
        unit={unit}
        primary={theme.primary}
        secondary={theme.secondary}
        fontFamily={theme.fontFamily}
        label={projectName}
        visible={frame >= pinStart}
        pinSpring={pinSpring}
        labelIn={labelIn}
        pulse={pulse}
      />
      <MapAttribution unit={unit} fontFamily={theme.fontFamily} />
    </AbsoluteFill>
  );
};
