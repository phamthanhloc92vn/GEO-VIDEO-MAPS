import type { LngLat, Scene, SceneType, VideoSpec } from '@geovideo/scene-spec';

/**
 * Pure editing operations on a VideoSpec. Every function returns a NEW spec (the input is never
 * mutated) and keeps the cross-field rules of the schema satisfied: unique scene ids, transitions
 * shorter than the scenes they overlap, stale generated narration audio removed.
 */

export interface SceneTypeInfo {
  type: SceneType;
  label: string;
  hint: string;
  defaultDurationSec: number;
}

export const SCENE_TYPES: readonly SceneTypeInfo[] = [
  {
    type: 'globe_zoom_in',
    label: 'Địa cầu zoom vào dự án',
    hint: 'Mở đầu: từ quả địa cầu zoom tới vị trí dự án.',
    defaultDurationSec: 6,
  },
  {
    type: 'location_highlight',
    label: 'Vị trí dự án',
    hint: 'Bản đồ khu vực, ranh dự án, vòng bán kính 1 - 3 - 5 km.',
    defaultDurationSec: 8,
  },
  {
    type: 'connectivity',
    label: 'Kết nối tiện ích',
    hint: 'Tuyến đường từ dự án tới trường học, bệnh viện, sân bay...',
    defaultDurationSec: 10,
  },
  {
    type: 'amenities_grid',
    label: 'Tiện ích nội khu',
    hint: 'Lưới biểu tượng: hồ bơi, phòng gym, công viên...',
    defaultDurationSec: 6,
  },
  {
    type: 'photo_kenburns',
    label: 'Ảnh dự án',
    hint: 'Ảnh thực tế chuyển động nhẹ, kèm chú thích.',
    defaultDurationSec: 8,
  },
  {
    type: 'floorplan_reveal',
    label: 'Mặt bằng căn hộ',
    hint: 'Mặt bằng hiện dần, kèm diện tích.',
    defaultDurationSec: 6,
  },
  {
    type: 'progress_timeline',
    label: 'Tiến độ dự án',
    hint: 'Các mốc thời gian đã và sắp hoàn thành.',
    defaultDurationSec: 6,
  },
  {
    type: 'price_cta',
    label: 'Giá bán và liên hệ',
    hint: 'Kết thúc: giá, hotline, mã QR.',
    defaultDurationSec: 6,
  },
];

export const sceneTypeInfo = (type: SceneType): SceneTypeInfo =>
  SCENE_TYPES.find((t) => t.type === type) ?? (SCENE_TYPES[0] as SceneTypeInfo);

export const MIN_SCENE_SEC = 0.5;
export const MAX_SCENE_SEC = 120;

// ------------------------------------------------------------------ ids

/** `base`, `base-2`, `base-3`... the first id not used by the spec. */
export function uniqueSceneId(spec: Pick<VideoSpec, 'scenes'>, base: string): string {
  const used = new Set(spec.scenes.map((s) => s.id));
  const root = base.replace(/-\d+$/, '') || 'scene';
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${root}-${n}`;
    if (!used.has(candidate)) return candidate;
  }
}

// ------------------------------------------------------------------ transitions

const ROUND = (n: number) => Math.round(n * 100) / 100;

/**
 * Re-establishes the transition rules after durations or order changed: a transition must be
 * shorter than its scene and the previous one, and incoming + outgoing overlaps must fit inside a
 * scene. Too-long transitions are shortened (never lengthened); one that cannot fit becomes `none`.
 */
export function normalizeTransitions(spec: VideoSpec): VideoSpec {
  const scenes = spec.scenes.map((s) => ({ ...s })) as Scene[];
  const overlap = (s: Scene | undefined) =>
    s?.transition && s.transition.type !== 'none' ? s.transition.durationSec : 0;
  const shrink = (scene: Scene, limit: number) => {
    const t = scene.transition;
    if (!t || t.type === 'none') return;
    if (t.durationSec < limit) return;
    const fitted = ROUND(Math.floor((limit - 0.05) * 10) / 10);
    scene.transition =
      fitted >= 0.1 ? { ...t, durationSec: fitted } : { type: 'none', durationSec: 0 };
  };
  scenes.forEach((scene, i) => {
    const prev = scenes[i - 1];
    shrink(scene, prev ? Math.min(scene.durationSec, prev.durationSec) : scene.durationSec);
  });
  scenes.forEach((scene, i) => {
    const next = scenes[i + 1];
    if (!next) return;
    const incoming = i > 0 ? overlap(scene) : 0;
    const outgoing = overlap(next);
    if (incoming > 0 && outgoing > 0 && incoming + outgoing >= scene.durationSec) {
      shrink(next, scene.durationSec - incoming);
    }
  });
  return { ...spec, scenes };
}

// ------------------------------------------------------------------ scene factory

/** Where a new "destination" is put relative to the project (about 2 km east, 1 km north). */
const NEARBY: [number, number] = [0.02, 0.01];

const clampLng = (v: number): number => Math.min(180, Math.max(-180, v));
const clampLat = (v: number): number => Math.min(90, Math.max(-90, v));
export const offsetLngLat = (p: LngLat, dLng: number, dLat: number): LngLat => [
  Math.round(clampLng(p[0] + dLng) * 1e5) / 1e5,
  Math.round(clampLat(p[1] + dLat) * 1e5) / 1e5,
];

const firstAssetOf = (spec: VideoSpec, kinds: string[]): string | undefined =>
  spec.assets.find((a) => kinds.includes(a.kind))?.id;

/** Whether a scene of this type can be added with valid defaults (photo scenes need an image). */
export function canAddSceneType(spec: VideoSpec, type: SceneType): boolean {
  if (type === 'photo_kenburns') return firstAssetOf(spec, ['image']) !== undefined;
  if (type === 'floorplan_reveal') return firstAssetOf(spec, ['floorplan', 'image']) !== undefined;
  return true;
}

export function createScene(type: SceneType, spec: VideoSpec, today = new Date()): Scene {
  const id = uniqueSceneId(spec, type.replace(/_/g, '-'));
  const durationSec = sceneTypeInfo(type).defaultDurationSec;
  const at = spec.project.location;
  const base = { id, durationSec, transition: { type: 'fade' as const, durationSec: 1 } };
  switch (type) {
    case 'globe_zoom_in':
      return { ...base, type, target: at };
    case 'location_highlight':
      return {
        ...base,
        type,
        center: at,
        zoom: 15.5,
        pinLabel: spec.project.name,
        showRadiusKm: [1, 3],
      };
    case 'connectivity':
      return {
        ...base,
        type,
        origin: at,
        destinations: [
          {
            name: 'Điểm đến mới',
            location: offsetLngLat(at, NEARBY[0], NEARBY[1]),
            category: 'other',
            mode: 'drive',
          },
        ],
      };
    case 'amenities_grid':
      return {
        ...base,
        type,
        title: 'Tiện ích nội khu',
        items: [
          { name: 'Hồ bơi', icon: 'pool' },
          { name: 'Phòng gym', icon: 'dumbbell' },
          { name: 'Công viên', icon: 'tree' },
        ],
      };
    case 'photo_kenburns': {
      const asset = firstAssetOf(spec, ['image']);
      return { ...base, type, assetIds: asset ? [asset] : [] };
    }
    case 'floorplan_reveal':
      return {
        ...base,
        type,
        assetId: firstAssetOf(spec, ['floorplan', 'image']) ?? '',
        title: 'Mặt bằng căn hộ',
      };
    case 'progress_timeline':
      return {
        ...base,
        type,
        milestones: [{ date: today.toISOString().slice(0, 10), label: 'Khởi công', done: true }],
      };
    case 'price_cta':
      return {
        ...base,
        type,
        headline: 'Liên hệ ngay hôm nay',
        ...(spec.project.priceText ? { priceText: spec.project.priceText } : {}),
        ...(spec.project.hotline ? { hotline: spec.project.hotline } : {}),
      };
  }
}

// ------------------------------------------------------------------ scene list operations

export const indexOfScene = (spec: Pick<VideoSpec, 'scenes'>, id: string): number =>
  spec.scenes.findIndex((s) => s.id === id);

/** Adds a scene after index `afterIndex` (default: at the end). The first scene has no transition. */
export function addScene(
  spec: VideoSpec,
  type: SceneType,
  afterIndex: number = spec.scenes.length - 1,
  today?: Date,
): { spec: VideoSpec; id: string } {
  const scene = createScene(type, spec, today);
  const at = Math.min(Math.max(afterIndex + 1, 0), spec.scenes.length);
  const scenes = [...spec.scenes];
  scenes.splice(at, 0, scene);
  if (at === 0 && scenes[1]) {
    // the new first scene has nothing to overlap
    delete (scenes[0] as { transition?: unknown }).transition;
    const old = scenes[1];
    if (old && !old.transition)
      scenes[1] = { ...old, transition: { type: 'fade', durationSec: 1 } };
  }
  return { spec: normalizeTransitions({ ...spec, scenes }), id: scene.id };
}

/** A copy right after the original. Generated narration audio is not copied (it belongs to the original). */
export function duplicateScene(
  spec: VideoSpec,
  id: string,
): { spec: VideoSpec; id: string } | null {
  const index = indexOfScene(spec, id);
  const original = spec.scenes[index];
  if (!original) return null;
  const copy = structuredClone(original) as Scene;
  copy.id = uniqueSceneId(spec, `${original.id}-copy`);
  delete copy.narrationAudio;
  const scenes = [...spec.scenes];
  scenes.splice(index + 1, 0, copy);
  return { spec: normalizeTransitions({ ...spec, scenes }), id: copy.id };
}

/** Removes a scene. The last remaining scene cannot be deleted (a video needs at least one). */
export function deleteScene(spec: VideoSpec, id: string): VideoSpec {
  if (spec.scenes.length <= 1) return spec;
  const scenes = spec.scenes.filter((s) => s.id !== id);
  if (scenes.length === spec.scenes.length) return spec;
  return normalizeTransitions({ ...spec, scenes });
}

/** Moves the scene at `from` so that it ends up at index `to`. */
export function moveScene(spec: VideoSpec, from: number, to: number): VideoSpec {
  const n = spec.scenes.length;
  if (from === to || from < 0 || from >= n || to < 0 || to >= n) return spec;
  const scenes = [...spec.scenes];
  const [moved] = scenes.splice(from, 1);
  if (!moved) return spec;
  scenes.splice(to, 0, moved);
  return normalizeTransitions({ ...spec, scenes });
}

/** Fields of a scene that can be patched (any scene field; `undefined` removes the field). */
export type ScenePatch = Record<string, unknown>;

/**
 * Applies a patch to one scene. `undefined` values delete the key (the schema is strict and many
 * optional fields must be absent rather than empty). Changing the narration text drops the
 * generated `narrationAudio` (it no longer matches the words).
 */
export function updateScene(spec: VideoSpec, id: string, patch: ScenePatch): VideoSpec {
  const index = indexOfScene(spec, id);
  const current = spec.scenes[index];
  if (!current) return spec;
  const next: Record<string, unknown> = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete next[key];
    else next[key] = value;
  }
  if ('narration' in patch && patch['narration'] !== current.narration)
    delete next['narrationAudio'];
  const scenes = [...spec.scenes];
  scenes[index] = next as Scene;
  const out = { ...spec, scenes };
  return 'durationSec' in patch || 'transition' in patch ? normalizeTransitions(out) : out;
}

/** Replaces a whole scene (the advanced JSON editor). */
export function replaceScene(spec: VideoSpec, id: string, scene: Scene): VideoSpec {
  const index = indexOfScene(spec, id);
  if (index < 0) return spec;
  const scenes = [...spec.scenes];
  scenes[index] = scene;
  return normalizeTransitions({ ...spec, scenes });
}

// ------------------------------------------------------------------ project-level

export function updateMeta(spec: VideoSpec, patch: Partial<VideoSpec['meta']>): VideoSpec {
  return { ...spec, meta: { ...spec.meta, ...patch } };
}

export function updateProject(spec: VideoSpec, patch: Partial<VideoSpec['project']>): VideoSpec {
  const project: Record<string, unknown> = { ...spec.project };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete project[k];
    else project[k] = v;
  }
  return { ...spec, project: project as VideoSpec['project'] };
}

export function updateBrand(spec: VideoSpec, patch: Partial<VideoSpec['brand']>): VideoSpec {
  const brand: Record<string, unknown> = { ...spec.brand };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete brand[k];
    else brand[k] = v;
  }
  return { ...spec, brand: brand as VideoSpec['brand'] };
}

type AudioPatch = { [K in keyof NonNullable<VideoSpec['audio']>]?: unknown };

export function updateAudio(spec: VideoSpec, patch: AudioPatch): VideoSpec {
  const audio: Record<string, unknown> = {
    musicVolume: 0.3,
    ...(spec.audio ?? {}),
  };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete audio[k];
    else audio[k] = v;
  }
  return { ...spec, audio: audio as NonNullable<VideoSpec['audio']> };
}

/** Adds an uploaded file to `spec.assets` (no-op when the id is already there). */
export function addAsset(
  spec: VideoSpec,
  asset: { id: string; kind: VideoSpec['assets'][number]['kind']; url: string; alt?: string },
): VideoSpec {
  if (spec.assets.some((a) => a.id === asset.id)) return spec;
  return { ...spec, assets: [...spec.assets, asset] };
}

// ------------------------------------------------------------------ relocation

const shift = (p: LngLat, dLng: number, dLat: number): LngLat => offsetLngLat(p, dLng, dLat);

/**
 * Moves the whole video to a new project location: every coordinate (boundary, camera keyframes,
 * map centers, connectivity origin and destinations) is translated by the same offset, and baked
 * routes are dropped (they would lead to the old place). Returns the new spec; the scene content
 * stays editable.
 */
export function relocateSpec(spec: VideoSpec, to: LngLat): VideoSpec {
  const from = spec.project.location;
  const dLng = to[0] - from[0];
  const dLat = to[1] - from[1];
  const move = (p: LngLat) => shift(p, dLng, dLat);
  const moveRing = (poly: LngLat[][]) => poly.map((ring) => ring.map(move));
  const scenes = spec.scenes.map((scene): Scene => {
    switch (scene.type) {
      case 'globe_zoom_in':
        return {
          ...scene,
          target: move(scene.target),
          ...(scene.camera
            ? { camera: scene.camera.map((k) => ({ ...k, center: move(k.center) })) }
            : {}),
        };
      case 'location_highlight':
        return {
          ...scene,
          center: move(scene.center),
          ...(scene.boundary ? { boundary: moveRing(scene.boundary) } : {}),
        };
      case 'connectivity':
        return {
          ...scene,
          origin: move(scene.origin),
          destinations: scene.destinations.map((d) => {
            const moved = { ...d, location: move(d.location) };
            delete moved.route;
            return moved;
          }),
        };
      default:
        return scene;
    }
  });
  return {
    ...spec,
    project: {
      ...spec.project,
      location: to,
      ...(spec.project.boundary ? { boundary: moveRing(spec.project.boundary) } : {}),
    },
    scenes,
  };
}

/** Sum of the scenes, minus transition overlaps, in seconds (the same rule as the renderer). */
export function totalSeconds(spec: Pick<VideoSpec, 'scenes'>): number {
  let end = 0;
  spec.scenes.forEach((s, i) => {
    const overlap =
      i > 0 && s.transition && s.transition.type !== 'none' ? s.transition.durationSec : 0;
    end = end - overlap + s.durationSec;
  });
  return Math.round(end * 100) / 100;
}
