import { describe, expect, it } from 'vitest';
import { exampleSpec, getTotalDurationSec } from '@geovideo/scene-spec';
import type { VideoSpec } from '@geovideo/scene-spec';
import {
  addAsset,
  addScene,
  canAddSceneType,
  deleteScene,
  duplicateScene,
  moveScene,
  normalizeTransitions,
  relocateSpec,
  totalSeconds,
  uniqueSceneId,
  updateAudio,
  updateScene,
} from '../src/lib/spec-edit.js';
import { checkSpec } from '../src/lib/spec-validate.js';

const base = (): VideoSpec => structuredClone(exampleSpec);
const valid = (spec: VideoSpec) => {
  const c = checkSpec(spec);
  expect(c.ok ? [] : c.issues).toEqual([]);
};

describe('scene list operations keep the spec valid', () => {
  it('the example itself is valid', () => valid(base()));

  it('reorders scenes and re-fits transitions (a 0.5 s scene next to a 1 s fade)', () => {
    let spec = updateScene(base(), 'amenities', { durationSec: 0.5 });
    valid(spec);
    spec = moveScene(spec, 3, 0);
    expect(spec.scenes[0]?.id).toBe('amenities');
    valid(spec);
    spec = moveScene(spec, 0, spec.scenes.length - 1);
    valid(spec);
    expect(spec.scenes.at(-1)?.id).toBe('amenities');
  });

  it('every move between every pair of positions stays valid', () => {
    const spec = base();
    const n = spec.scenes.length;
    for (let from = 0; from < n; from++) {
      for (let to = 0; to < n; to++) valid(moveScene(spec, from, to));
    }
  });

  it('ignores impossible moves and does not mutate the input', () => {
    const spec = base();
    const before = JSON.stringify(spec);
    expect(moveScene(spec, 2, 2)).toBe(spec);
    expect(moveScene(spec, -1, 2)).toBe(spec);
    expect(moveScene(spec, 1, 99)).toBe(spec);
    moveScene(spec, 0, 3);
    expect(JSON.stringify(spec)).toBe(before);
  });

  it('adds every scene type that can be added, with unique ids', () => {
    let spec = base();
    for (const type of [
      'globe_zoom_in',
      'location_highlight',
      'connectivity',
      'amenities_grid',
      'photo_kenburns',
      'floorplan_reveal',
      'progress_timeline',
      'price_cta',
    ] as const) {
      expect(canAddSceneType(spec, type)).toBe(true);
      spec = addScene(spec, type, 1).spec;
      valid(spec);
    }
    const ids = spec.scenes.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(spec.scenes).toHaveLength(16);
  });

  it('photo scenes cannot be added when the video has no image', () => {
    const spec = { ...base(), assets: [], brand: { ...base().brand } };
    delete (spec.brand as { logoAssetId?: string }).logoAssetId;
    expect(canAddSceneType(spec, 'photo_kenburns')).toBe(false);
    expect(canAddSceneType(spec, 'floorplan_reveal')).toBe(false);
    expect(canAddSceneType(spec, 'price_cta')).toBe(true);
  });

  it('a scene added in front becomes the first one and the old first gets a transition', () => {
    const { spec, id } = addScene(base(), 'price_cta', -1);
    expect(spec.scenes[0]?.id).toBe(id);
    expect(spec.scenes[0]?.transition).toBeUndefined();
    expect(spec.scenes[1]?.transition).toMatchObject({ type: 'fade' });
    valid(spec);
  });

  it('duplicates a scene after the original with a fresh id and without generated audio', () => {
    const withAudio = updateAudio(base(), { musicVolume: 0.2 });
    const spec = {
      ...withAudio,
      assets: [...withAudio.assets, { id: 'clip', kind: 'audio' as const, url: 'asset:clip' }],
      scenes: withAudio.scenes.map((s) =>
        s.id === 'location'
          ? { ...s, narrationAudio: { assetId: 'clip', offsetSec: 0, durationSec: 2 } }
          : s,
      ),
    };
    valid(spec);
    const dup = duplicateScene(spec, 'location');
    expect(dup).not.toBeNull();
    const out = dup?.spec as VideoSpec;
    const i = out.scenes.findIndex((s) => s.id === 'location');
    expect(out.scenes[i + 1]?.id).toBe(dup?.id);
    expect(dup?.id).not.toBe('location');
    expect(out.scenes[i + 1]?.narrationAudio).toBeUndefined();
    expect(out.scenes[i]?.narrationAudio).toBeDefined();
    valid(out);
  });

  it('deletes scenes but never the last one', () => {
    let spec = base();
    while (spec.scenes.length > 1) {
      spec = deleteScene(spec, spec.scenes[0]?.id ?? '');
      valid(spec);
    }
    expect(deleteScene(spec, spec.scenes[0]?.id ?? '')).toBe(spec);
    expect(deleteScene(base(), 'nope').scenes).toHaveLength(8);
  });

  it('deleting a middle scene re-fits transitions across the gap', () => {
    let spec = updateScene(base(), 'connectivity', { durationSec: 0.5 });
    spec = deleteScene(spec, 'location');
    valid(spec);
  });
});

describe('updateScene', () => {
  it('patches fields and deletes keys set to undefined (strict schema)', () => {
    let spec = updateScene(base(), 'cta', { hotline: undefined, priceText: 'Từ 3 tỷ' });
    const cta = spec.scenes.find((s) => s.id === 'cta');
    expect(cta && 'hotline' in cta).toBe(false);
    expect(cta?.type === 'price_cta' && cta.priceText).toBe('Từ 3 tỷ');
    valid(spec);
    spec = updateScene(spec, 'ghost', { durationSec: 3 });
    valid(spec);
  });

  it('drops the generated narration audio when the words change, not when they stay', () => {
    const withAudio: VideoSpec = {
      ...base(),
      assets: [...base().assets, { id: 'clip', kind: 'audio', url: 'asset:clip' }],
      scenes: base().scenes.map((s) =>
        s.id === 'cta'
          ? { ...s, narrationAudio: { assetId: 'clip', offsetSec: 0, durationSec: 2 } }
          : s,
      ),
    };
    const same = updateScene(withAudio, 'cta', { narration: withAudio.scenes.at(-1)?.narration });
    expect(same.scenes.at(-1)?.narrationAudio).toBeDefined();
    const changed = updateScene(withAudio, 'cta', { narration: 'Lời mới.' });
    expect(changed.scenes.at(-1)?.narrationAudio).toBeUndefined();
    valid(changed);
  });

  it('shortening a scene shortens the transitions that no longer fit', () => {
    const spec = updateScene(base(), 'location', { durationSec: 1 });
    valid(spec);
    const t = spec.scenes.find((s) => s.id === 'location')?.transition;
    expect(t?.durationSec ?? 0).toBeLessThan(1);
  });

  it('total duration matches the schema package timeline', () => {
    const spec = moveScene(base(), 0, 5);
    expect(totalSeconds(spec)).toBeCloseTo(getTotalDurationSec(spec), 5);
  });
});

describe('normalizeTransitions', () => {
  it('turns a transition that cannot fit into "none"', () => {
    const spec = base();
    spec.scenes[1] = {
      ...spec.scenes[1],
      durationSec: 0.5,
      transition: { type: 'fade', durationSec: 0.5 },
    } as never;
    const out = normalizeTransitions(spec);
    valid(out);
  });
});

describe('ids and assets', () => {
  it('uniqueSceneId counts up', () => {
    const spec = base();
    expect(uniqueSceneId(spec, 'new')).toBe('new');
    expect(uniqueSceneId(spec, 'cta')).toBe('cta-2');
    expect(
      uniqueSceneId(
        { scenes: [...spec.scenes, { ...spec.scenes[0], id: 'cta-2' } as never] },
        'cta',
      ),
    ).toBe('cta-3');
  });

  it('addAsset is idempotent', () => {
    const a = { id: 'ast_1', kind: 'image' as const, url: 'asset:ast_1' };
    const once = addAsset(base(), a);
    expect(addAsset(once, a)).toBe(once);
    valid(once);
  });
});

describe('relocateSpec', () => {
  it('moves every coordinate by the same offset, drops routes, stays valid', () => {
    const spec = base();
    const to: [number, number] = [105.8342, 21.0278]; // Hà Nội
    const out = relocateSpec(spec, to);
    valid(out);
    expect(out.project.location).toEqual(to);
    const globe = out.scenes.find((s) => s.type === 'globe_zoom_in');
    expect(globe?.type === 'globe_zoom_in' && globe.target).toEqual(to);
    const conn = out.scenes.find((s) => s.type === 'connectivity');
    expect(conn?.type === 'connectivity' && conn.origin).toEqual(to);
    expect(
      conn?.type === 'connectivity' && conn.destinations.every((d) => d.route === undefined),
    ).toBe(true);
    const dLng = to[0] - spec.project.location[0];
    const orig = spec.scenes.find((s) => s.type === 'connectivity');
    if (conn?.type === 'connectivity' && orig?.type === 'connectivity') {
      expect(conn.destinations[0]?.location[0]).toBeCloseTo(
        (orig.destinations[0]?.location[0] ?? 0) + dLng,
        4,
      );
    }
  });
});
