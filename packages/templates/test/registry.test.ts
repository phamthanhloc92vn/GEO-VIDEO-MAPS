import { describe, expect, it } from 'vitest';
import { SceneSchema, exampleSpec } from '@geovideo/scene-spec';
import type { SceneType } from '@geovideo/scene-spec';
import { sceneComponents } from '../src/scenes/registry.js';
import { createPresentation, getTransitionKind } from '../src/transitions.js';
import {
  PIN_VISIBLE_FRACTION,
  getGlobeCamera,
  getPinStartFrame,
  getSceneProgress,
} from '../src/globe-camera.js';
import { DEFAULT_MAP_ATTRIBUTION, DEFAULT_MAP_STYLE_URL } from '../src/map-config.js';

describe('sceneComponents registry', () => {
  it('has exactly one component for every scene type in the schema', () => {
    const schemaTypes = SceneSchema.options.map((o) => o.shape.type.value as SceneType).sort();
    expect(Object.keys(sceneComponents).sort()).toEqual(schemaTypes);
    for (const component of Object.values(sceneComponents)) {
      expect(typeof component).toBe('function');
    }
  });

  it('covers every scene type used by the example spec', () => {
    for (const scene of exampleSpec.scenes) expect(sceneComponents[scene.type]).toBeDefined();
  });
});

describe('transition mapping', () => {
  it('maps spec transitions to presentation kinds', () => {
    expect(getTransitionKind(undefined)).toBeNull();
    expect(getTransitionKind({ type: 'none', durationSec: 1 })).toBeNull();
    expect(getTransitionKind({ type: 'fade', durationSec: 1 })).toBe('fade');
    expect(getTransitionKind({ type: 'slide', durationSec: 1 })).toBe('slide');
    expect(getTransitionKind({ type: 'zoom', durationSec: 1 })).toBe('zoom');
  });

  it('creates a presentation with a component for every kind', () => {
    for (const kind of ['fade', 'slide', 'zoom'] as const) {
      const p = createPresentation(kind);
      expect(p.component).toBeTruthy();
    }
  });
});

describe('globe camera', () => {
  const scene = exampleSpec.scenes[0];
  if (scene?.type !== 'globe_zoom_in') throw new Error('example scene 0 must be globe_zoom_in');

  it('progress reaches exactly 1 on the last frame and is clamped', () => {
    expect(getSceneProgress(0, 180)).toBe(0);
    expect(getSceneProgress(179, 180)).toBe(1);
    expect(getSceneProgress(500, 180)).toBe(1);
    expect(getSceneProgress(0, 1)).toBe(1);
  });

  it('first frame is the first keyframe, last frame is the last keyframe', () => {
    const first = getGlobeCamera(scene, 0, 180, 1920);
    const last = getGlobeCamera(scene, 179, 180, 1920);
    expect(first.zoom).toBe(scene.camera?.[0]?.zoom);
    expect(last).toMatchObject({ zoom: 14.5, pitch: 55, bearing: 30 });
  });

  it('falls back to the default keyframes when scene.camera is absent', () => {
    const rest = { ...scene, camera: undefined };
    const last = getGlobeCamera(rest, 239, 240, 1920);
    expect(last.zoom).toBe(15);
    expect(last.center).toEqual(scene.target);
  });

  it('pin appears in the last quarter', () => {
    expect(PIN_VISIBLE_FRACTION).toBe(0.25);
    expect(getPinStartFrame(180)).toBe(135);
  });

  it('defaults to OpenFreeMap with the required attribution', () => {
    expect(DEFAULT_MAP_STYLE_URL).toContain('tiles.openfreemap.org');
    expect(DEFAULT_MAP_ATTRIBUTION).toContain('OpenStreetMap contributors');
    expect(DEFAULT_MAP_ATTRIBUTION).toContain('OpenMapTiles');
  });
});
