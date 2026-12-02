import { parseVideoSpec } from '@geovideo/scene-spec';
import type { LngLat, SpecError, VideoSpec, VideoSpecInput } from '@geovideo/scene-spec';
import type { ProjectBrief } from './brief.js';
import { ICON_NAMES, SCENE_KINDS } from './draft.js';
import type { DraftDestination, DraftScene, SceneKind, ScriptDraft } from './draft.js';

/** A draft destination after geocoding / routing (all real data). */
export interface ResolvedDestination {
  name: string;
  category: DraftDestination['category'];
  mode: DraftDestination['mode'];
  /** null = the geocoder found nothing: the destination is dropped. */
  lngLat: LngLat | null;
  /** Road geometry from the project (>= 2 points), when OSRM answered. */
  route?: LngLat[] | undefined;
  /** Whole minutes from OSRM (drive) or distance / 4.8 km/h (walk). */
  travelMinutes?: number | undefined;
}

export interface GeoData {
  projectLngLat: LngLat;
  destinations: ResolvedDestination[];
}

export type BuildResult =
  | { ok: true; spec: VideoSpec; input: VideoSpecInput; warnings: string[] }
  | { ok: false; issues: SpecError[]; input: VideoSpecInput; warnings: string[] };

type Scene = VideoSpecInput['scenes'][number];

export const DEFAULT_PRIMARY_COLOR = '#0B3D6B'; // navy
export const DEFAULT_SECONDARY_COLOR = '#F2A93B'; // amber
export const DEFAULT_FONT = 'Be Vietnam Pro';
export const DEFAULT_MUSIC_VOLUME = 0.6;
export const LOCATION_ZOOM = 15.5;
export const DEFAULT_RADIUS_KM = [1, 3, 5];
export const MAX_DESTINATIONS = 5;
export const MAX_PHOTOS = 6;
export const MAX_AMENITIES = 12;
/** Longest cross-fade between two scenes, seconds. */
export const MAX_TRANSITION_SEC = 1;
/** Narration speed above which a warning is reported (words per second of scene time). */
export const MAX_WORDS_PER_SEC = 3;

const DEFAULT_AMENITIES_TITLE = 'Tiện ích nội khu';

/** Allowed scene length (seconds) per kind. Photos depend on how many are shown. */
function durationLimits(kind: SceneKind, photoCount: number): [number, number] {
  switch (kind) {
    case 'globe_zoom_in':
      return [4, 8];
    case 'location_highlight':
      return [6, 10];
    case 'connectivity':
      return [8, 14];
    case 'amenities_grid':
      return [5, 9];
    case 'photo_kenburns':
      return [Math.max(4, 2.5 * photoCount), Math.min(16, Math.max(8, 4 * photoCount))];
    case 'floorplan_reveal':
      return [4, 8];
    case 'progress_timeline':
      return [5, 9];
    case 'price_cta':
      return [5, 8];
  }
}

const SCENE_IDS: Record<SceneKind, string> = {
  globe_zoom_in: 'intro-globe',
  location_highlight: 'location',
  connectivity: 'connectivity',
  amenities_grid: 'amenities',
  photo_kenburns: 'photos',
  floorplan_reveal: 'floorplan',
  progress_timeline: 'progress',
  price_cta: 'cta',
};

const clean = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();
const round05 = (n: number): number => Math.round(n * 2) / 2;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

function countWords(s: string): number {
  return s.split(/\s+/).filter(Boolean).length;
}

function validIndexes(raw: readonly number[] | null, length: number): number[] {
  const seen = new Set<number>();
  for (const n of raw ?? []) {
    if (Number.isInteger(n) && n >= 0 && n < length) seen.add(n);
  }
  return [...seen];
}

interface Planned {
  kind: SceneKind;
  draft: DraftScene;
  scene: Scene;
  minSec: number;
  maxSec: number;
  durationSec: number;
  transitionType: 'none' | 'fade' | 'slide' | 'zoom';
}

/** Total length given durations and the overlaps `applyTransitions` would produce. */
function totalSec(planned: readonly Planned[]): number {
  let total = 0;
  planned.forEach((p, i) => {
    total += p.durationSec;
    if (i > 0) total -= transitionLength(p, planned[i - 1] as Planned);
  });
  return total;
}

/**
 * Transition overlap: at most 1 s and at most 30 % of both scenes it touches, so a scene's
 * incoming + outgoing overlaps (<= 60 % of its length) always fit inside it (the VideoSpec
 * cross-validation rule). Rounded down to 0.05 s; shorter than 0.2 s means a hard cut.
 */
function transitionLength(p: Planned, prev: Planned): number {
  if (p.transitionType === 'none') return 0;
  const raw = Math.min(MAX_TRANSITION_SEC, 0.3 * p.durationSec, 0.3 * prev.durationSec);
  const len = Math.floor(raw * 20 + 1e-9) / 20;
  return len < 0.2 ? 0 : len;
}

/**
 * Turns the AI draft + brief + real geodata into a validated VideoSpec. Pure: no network. Anything
 * factual (price, hotline, QR, milestones, floorplan area, coordinates, travel times) comes from the
 * brief or the geodata, never from the draft. Durations are clamped per scene kind, scaled toward
 * the target length and transitions are shortened so the timeline rules always hold.
 */
export function buildVideoSpec(brief: ProjectBrief, draft: ScriptDraft, geo: GeoData): BuildResult {
  const warnings: string[] = [];
  const photos = brief.photos ?? [];
  const floorplans = brief.floorplans ?? [];
  const usedAssets = new Set<string>();

  const photoId = (i: number) => `photo-${i + 1}`;
  const floorplanId = (i: number) => `floorplan-${i + 1}`;

  const planned: Planned[] = [];
  const seenKinds = new Set<SceneKind>();

  for (const d of draft.scenes) {
    if (seenKinds.has(d.kind)) {
      warnings.push(`Bỏ scene trùng loại ${d.kind}.`);
      continue;
    }
    const base = {
      id: SCENE_IDS[d.kind],
      durationSec: 0, // set after planning
    };
    const narration = clean(d.narration);
    const extra = narration ? { narration } : {};
    let scene: Scene | null = null;
    let photoCount = 0;

    switch (d.kind) {
      case 'globe_zoom_in': {
        const label = clean(d.label);
        scene = {
          ...base,
          type: 'globe_zoom_in',
          target: geo.projectLngLat,
          ...(label ? { label } : {}),
          ...extra,
        };
        break;
      }
      case 'location_highlight': {
        const rings = [...new Set((d.radiusKm ?? []).filter((r) => r > 0 && r <= 30))].sort(
          (a, b) => a - b,
        );
        scene = {
          ...base,
          type: 'location_highlight',
          center: geo.projectLngLat,
          zoom: LOCATION_ZOOM,
          pinLabel: clean(d.label) || brief.name,
          showRadiusKm: rings.length ? rings.slice(0, 4) : DEFAULT_RADIUS_KM,
          ...extra,
        };
        break;
      }
      case 'connectivity': {
        const found = geo.destinations.filter(
          (x): x is ResolvedDestination & { lngLat: LngLat } => x.lngLat !== null,
        );
        const dropped = geo.destinations.filter((x) => x.lngLat === null);
        for (const x of dropped) warnings.push(`Bỏ tiện ích "${x.name}": không tìm thấy toạ độ.`);
        if (!found.length) {
          warnings.push('Bỏ scene kết nối: không có tiện ích nào tìm được toạ độ.');
          break;
        }
        scene = {
          ...base,
          type: 'connectivity',
          origin: geo.projectLngLat,
          destinations: found.slice(0, MAX_DESTINATIONS).map((x) => ({
            name: x.name,
            location: x.lngLat,
            category: x.category,
            mode: x.mode,
            ...(x.travelMinutes !== undefined && x.travelMinutes > 0
              ? { travelMinutes: x.travelMinutes }
              : {}),
            ...(x.route && x.route.length >= 2 ? { route: x.route } : {}),
          })),
          ...extra,
        };
        break;
      }
      case 'amenities_grid': {
        const names = (d.items?.length ? d.items : (brief.amenities ?? []))
          .map(clean)
          .filter(Boolean);
        const unique = [...new Set(names)].slice(0, MAX_AMENITIES);
        if (!unique.length) {
          warnings.push('Bỏ scene tiện ích: brief không có danh sách tiện ích.');
          break;
        }
        const hints = d.items?.length ? (d.iconHints ?? []) : [];
        scene = {
          ...base,
          type: 'amenities_grid',
          title: clean(d.title) || DEFAULT_AMENITIES_TITLE,
          items: unique.map((name, i) => {
            const icon = clean(hints[i]).toLowerCase();
            return (ICON_NAMES as readonly string[]).includes(icon) ? { name, icon } : { name };
          }),
          ...extra,
        };
        break;
      }
      case 'photo_kenburns': {
        if (!photos.length) {
          warnings.push('Bỏ scene ảnh: brief không có ảnh.');
          break;
        }
        let idx = validIndexes(d.photoIndexes, photos.length);
        if (!idx.length) idx = photos.map((_, i) => i);
        idx = idx.slice(0, MAX_PHOTOS);
        photoCount = idx.length;
        for (const i of idx) usedAssets.add(photoId(i));
        const captions = idx.map(
          (i, k) => clean(d.captions?.[k]) || clean(photos[i]?.caption) || '',
        );
        scene = {
          ...base,
          type: 'photo_kenburns',
          assetIds: idx.map(photoId),
          ...(captions.some(Boolean) ? { captions } : {}),
          ...extra,
        };
        break;
      }
      case 'floorplan_reveal': {
        if (!floorplans.length) {
          warnings.push('Bỏ scene mặt bằng: brief không có mặt bằng.');
          break;
        }
        const wanted = d.floorplanIndex;
        const i =
          wanted !== null && Number.isInteger(wanted) && wanted >= 0 && wanted < floorplans.length
            ? wanted
            : 0;
        const fp = floorplans[i];
        usedAssets.add(floorplanId(i));
        const title = clean(d.title) || clean(fp?.title);
        const areaText = clean(fp?.areaText);
        scene = {
          ...base,
          type: 'floorplan_reveal',
          assetId: floorplanId(i),
          ...(title ? { title } : {}),
          ...(areaText ? { areaText } : {}),
          ...extra,
        };
        break;
      }
      case 'progress_timeline': {
        const ms = [...(brief.milestones ?? [])].sort((a, b) => a.date.localeCompare(b.date));
        if (!ms.length) {
          warnings.push('Bỏ scene tiến độ: brief không có mốc tiến độ.');
          break;
        }
        scene = { ...base, type: 'progress_timeline', milestones: ms, ...extra };
        break;
      }
      case 'price_cta': {
        const qrUrl = brief.qrUrl ?? brief.website;
        scene = {
          ...base,
          type: 'price_cta',
          headline: clean(d.headline) || `Sở hữu ${brief.name} ngay hôm nay`,
          ...(brief.priceText ? { priceText: brief.priceText } : {}),
          ...(brief.hotline ? { hotline: brief.hotline } : {}),
          ...(qrUrl ? { qrUrl } : {}),
          ...extra,
        };
        break;
      }
    }
    if (!scene) continue;
    seenKinds.add(d.kind);
    const [minSec, maxSec] = durationLimits(d.kind, photoCount);
    planned.push({
      kind: d.kind,
      draft: d,
      scene,
      minSec,
      maxSec,
      durationSec: round05(clamp(d.durationSec, minSec, maxSec)),
      transitionType: d.transition,
    });
  }

  // Narrative arc order (the order of SCENE_KINDS): globe first ... call-to-action last.
  planned.sort((a, b) => SCENE_KINDS.indexOf(a.kind) - SCENE_KINDS.indexOf(b.kind));

  // Scale toward the target length (clamped per kind); a few passes since clamping can undo it.
  const target = brief.targetDurationSec;
  for (let pass = 0; pass < 6 && planned.length; pass++) {
    const total = totalSec(planned);
    if (Math.abs(total - target) / target <= 0.04) break;
    const factor = target / total;
    let changed = false;
    for (const p of planned) {
      const next = round05(clamp(p.durationSec * factor, p.minSec, p.maxSec));
      if (next !== p.durationSec) changed = true;
      p.durationSec = next;
    }
    if (!changed) break;
  }
  if (planned.length) {
    const total = totalSec(planned);
    if (Math.abs(total - target) / target > 0.15) {
      warnings.push(
        `Tổng thời lượng ${total.toFixed(1)} giây lệch nhiều so với mục tiêu ${target} giây ` +
          '(giới hạn thời lượng từng scene).',
      );
    }
  }

  const scenes: Scene[] = planned.map((p, i) => {
    const prev = planned[i - 1];
    const scene = { ...p.scene, durationSec: p.durationSec } as Scene;
    const len = prev ? transitionLength(p, prev) : 0;
    if (len > 0 && p.transitionType !== 'none') {
      scene.transition = { type: p.transitionType, durationSec: len };
    }
    const words = countWords(scene.narration ?? '');
    if (words / p.durationSec > MAX_WORDS_PER_SEC) {
      warnings.push(
        `Lời đọc scene ${scene.id} dài (${words} từ / ${p.durationSec} giây), có thể đọc không kịp.`,
      );
    }
    return scene;
  });

  if (planned.length && !seenKinds.has('price_cta')) {
    warnings.push('Kịch bản không có scene kêu gọi hành động (price_cta).');
  }

  // Assets: only what is used.
  const assets: NonNullable<VideoSpecInput['assets']> = [];
  if (brief.logoUrl) {
    assets.push({ id: 'logo', kind: 'logo', url: brief.logoUrl, alt: `Logo ${brief.name}` });
  }
  photos.forEach((p, i) => {
    if (!usedAssets.has(photoId(i))) return;
    assets.push({
      id: photoId(i),
      kind: 'image',
      url: p.url,
      ...(p.caption ? { alt: p.caption } : {}),
    });
  });
  floorplans.forEach((f, i) => {
    if (!usedAssets.has(floorplanId(i))) return;
    assets.push({
      id: floorplanId(i),
      kind: 'floorplan',
      url: f.url,
      ...(f.title ? { alt: f.title } : {}),
    });
  });
  if (brief.musicUrl) assets.push({ id: 'music', kind: 'audio', url: brief.musicUrl });

  const input: VideoSpecInput = {
    version: '1',
    meta: {
      title: clean(draft.title) || brief.name,
      aspectRatio: brief.aspectRatio,
      fps: 30,
      resolution: '1080p',
      language: 'vi',
    },
    project: {
      name: brief.name,
      ...(brief.developer ? { developer: brief.developer } : {}),
      location: geo.projectLngLat,
      address: brief.address,
      ...(brief.priceText ? { priceText: brief.priceText } : {}),
      ...(brief.hotline ? { hotline: brief.hotline } : {}),
    },
    brand: {
      primaryColor: brief.brand?.primaryColor ?? DEFAULT_PRIMARY_COLOR,
      secondaryColor: brief.brand?.secondaryColor ?? DEFAULT_SECONDARY_COLOR,
      fontFamily: brief.brand?.fontFamily ?? DEFAULT_FONT,
      ...(brief.logoUrl ? { logoAssetId: 'logo' } : {}),
    },
    assets,
    ...(brief.musicUrl
      ? { audio: { musicAssetId: 'music', musicVolume: DEFAULT_MUSIC_VOLUME } }
      : {}),
    scenes,
  };

  const parsed = parseVideoSpec(input);
  return parsed.success
    ? { ok: true, spec: parsed.data, input, warnings }
    : { ok: false, issues: parsed.errors, input, warnings };
}
