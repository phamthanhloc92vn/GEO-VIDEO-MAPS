import { describe, expect, it } from 'vitest';
import { getTotalDurationSec, parseVideoSpec } from '@geovideo/scene-spec';
import type { LngLat } from '@geovideo/scene-spec';
import { buildVideoSpec } from '../src/build.js';
import type { GeoData, ResolvedDestination } from '../src/build.js';
import { SCENE_KINDS } from '../src/draft.js';
import type { DraftScene, SceneKind, ScriptDraft } from '../src/draft.js';
import { PROJECT_LNGLAT, sakuraBrief, sakuraDraft, scene } from './helpers.js';

function dest(name: string, over: Partial<ResolvedDestination> = {}): ResolvedDestination {
  return {
    name,
    category: 'mall',
    mode: 'drive',
    lngLat: [106.74, 10.8],
    route: [PROJECT_LNGLAT, [106.74, 10.8]],
    travelMinutes: 12,
    ...over,
  };
}

const GEO: GeoData = {
  projectLngLat: PROJECT_LNGLAT,
  destinations: [
    dest('Ga Metro', { category: 'metro', mode: 'metro', travelMinutes: 7 }),
    dest('Vincom'),
    dest('Bệnh viện', { category: 'hospital', travelMinutes: 5 }),
    dest('Sân bay', { category: 'airport', travelMinutes: 19 }),
  ],
};

function build(brief = sakuraBrief(), draft = sakuraDraft(), geo = GEO) {
  const r = buildVideoSpec(brief, draft, geo);
  if (!r.ok) throw new Error('build failed: ' + JSON.stringify(r.issues));
  return r;
}

const types = (r: ReturnType<typeof build>) => r.spec.scenes.map((s) => s.type);
const draftOf = (...scenes: DraftScene[]): ScriptDraft => ({ title: 'T', scenes });

describe('buildVideoSpec: full sample', () => {
  it('builds a valid 8-scene spec in narrative order that matches the target length', () => {
    const r = build();
    expect(types(r)).toEqual([...SCENE_KINDS]);
    expect(parseVideoSpec(r.input).success).toBe(true);
    expect(getTotalDurationSec(r.spec)).toBeCloseTo(45, 0);
    expect(r.spec.meta).toMatchObject({ aspectRatio: '16:9', fps: 30, language: 'vi' });
    expect(r.spec.meta.title).toBe('Sakura Riverside - Căn hộ ven sông Thủ Đức');
  });

  it('uses the geodata for the project location, globe target, map center and origin', () => {
    const r = build();
    expect(r.spec.project.location).toEqual(PROJECT_LNGLAT);
    const [globe, loc, conn] = r.spec.scenes;
    expect(globe).toMatchObject({ type: 'globe_zoom_in', target: PROJECT_LNGLAT });
    expect(loc).toMatchObject({
      type: 'location_highlight',
      center: PROJECT_LNGLAT,
      zoom: 15.5,
      showRadiusKm: [1, 3, 5],
      pinLabel: 'Sakura Riverside',
    });
    expect(conn).toMatchObject({ type: 'connectivity', origin: PROJECT_LNGLAT });
  });

  it('takes facts only from the brief (price, hotline, QR, area, milestones, address)', () => {
    const r = build();
    const cta = r.spec.scenes.at(-1);
    expect(cta).toMatchObject({
      type: 'price_cta',
      priceText: 'Từ 2,8 tỷ đồng/căn',
      hotline: '0900 123 456',
      qrUrl: 'https://example.com/sakura-riverside',
    });
    expect(r.spec.project).toMatchObject({
      name: 'Sakura Riverside',
      address: expect.stringContaining('Xa lộ Hà Nội'),
      hotline: '0900 123 456',
    });
    const floor = r.spec.scenes.find((s) => s.type === 'floorplan_reveal');
    expect(floor).toMatchObject({ assetId: 'floorplan-1', areaText: '68 m²' });
    const progress = r.spec.scenes.find((s) => s.type === 'progress_timeline');
    expect(progress && 'milestones' in progress && progress.milestones).toHaveLength(3);
  });

  it('creates assets with stable ids from the brief and wires brand and audio', () => {
    const r = build();
    expect(r.spec.assets.map((a) => `${a.id}:${a.kind}`)).toEqual([
      'logo:logo',
      'photo-1:image',
      'photo-2:image',
      'floorplan-1:floorplan',
      'music:audio',
    ]);
    expect(r.spec.brand).toMatchObject({
      primaryColor: '#0B3D6B',
      secondaryColor: '#F2A93B',
      logoAssetId: 'logo',
    });
    expect(r.spec.audio).toEqual({ musicAssetId: 'music', musicVolume: 0.6 });
  });

  it('fills travelMinutes and routes from the geodata', () => {
    const r = build();
    const conn = r.spec.scenes.find((s) => s.type === 'connectivity');
    if (conn?.type !== 'connectivity') throw new Error('no connectivity');
    expect(conn.destinations.map((d) => d.travelMinutes)).toEqual([7, 12, 5, 19]);
    expect(conn.destinations.every((d) => d.route && d.route.length >= 2)).toBe(true);
    expect(conn.destinations[0]).toMatchObject({ mode: 'metro', category: 'metro' });
  });

  it('does not mutate its inputs', () => {
    const brief = sakuraBrief();
    const draft = sakuraDraft();
    const before = JSON.stringify([brief, draft, GEO]);
    build(brief, draft);
    expect(JSON.stringify([brief, draft, GEO])).toBe(before);
  });
});

describe('buildVideoSpec: missing data skips scenes', () => {
  it('no photos -> no photo scene, no photo assets, a warning', () => {
    const r = build(sakuraBrief({ photos: undefined }));
    expect(types(r)).not.toContain('photo_kenburns');
    expect(r.spec.assets.some((a) => a.kind === 'image')).toBe(false);
    expect(r.warnings.join(' ')).toMatch(/không có ảnh/);
  });

  it('no floorplans / milestones -> those scenes are dropped', () => {
    const r = build(sakuraBrief({ floorplans: undefined, milestones: [] }));
    expect(types(r)).not.toContain('floorplan_reveal');
    expect(types(r)).not.toContain('progress_timeline');
    expect(types(r).at(-1)).toBe('price_cta');
  });

  it('no amenities anywhere -> no amenities scene; brief amenities fill an empty item list', () => {
    const none = build(
      sakuraBrief({ amenities: undefined }),
      draftOf(scene('globe_zoom_in'), scene('amenities_grid', { items: null }), scene('price_cta')),
    );
    expect(types(none)).not.toContain('amenities_grid');

    const filled = build(
      sakuraBrief(),
      draftOf(scene('globe_zoom_in'), scene('amenities_grid', { items: [] }), scene('price_cta')),
    );
    const grid = filled.spec.scenes.find((s) => s.type === 'amenities_grid');
    expect(grid?.type === 'amenities_grid' && grid.items).toHaveLength(6);
  });

  it('a draft that wants a photo scene when there are no photos does not break the spec', () => {
    const r = build(
      sakuraBrief({ photos: [] }),
      draftOf(
        scene('globe_zoom_in'),
        scene('photo_kenburns', { photoIndexes: [0] }),
        scene('price_cta'),
      ),
    );
    expect(types(r)).toEqual(['globe_zoom_in', 'price_cta']);
  });

  it('omits logo, music and audio when the brief has none', () => {
    const r = build(sakuraBrief({ logoUrl: undefined, musicUrl: undefined }));
    expect(r.spec.brand.logoAssetId).toBeUndefined();
    expect(r.spec.audio).toBeUndefined();
    expect(r.spec.assets.some((a) => a.kind === 'logo' || a.kind === 'audio')).toBe(false);
  });

  it('omits price / hotline / QR from the CTA when the brief has none (never invented)', () => {
    const r = build(
      sakuraBrief({ priceText: undefined, hotline: undefined, qrUrl: undefined }),
      draftOf(scene('price_cta', { headline: 'Sở hữu ngay' })),
    );
    const cta = r.spec.scenes[0];
    expect(cta).toMatchObject({ type: 'price_cta', headline: 'Sở hữu ngay' });
    expect(cta && 'priceText' in cta).toBe(false);
    expect(cta && 'hotline' in cta).toBe(false);
    expect(cta && 'qrUrl' in cta).toBe(false);
  });

  it('uses `website` as the QR target when `qrUrl` is missing; supplies a default headline', () => {
    const r = build(
      sakuraBrief({ qrUrl: undefined, website: 'https://sakura.vn' }),
      draftOf(scene('price_cta', { headline: null })),
    );
    expect(r.spec.scenes[0]).toMatchObject({
      qrUrl: 'https://sakura.vn',
      headline: 'Sở hữu Sakura Riverside ngay hôm nay',
    });
  });

  it('warns when there is no call-to-action scene', () => {
    const r = build(sakuraBrief(), draftOf(scene('globe_zoom_in')));
    expect(r.warnings.join(' ')).toMatch(/price_cta/);
  });
});

describe('buildVideoSpec: connectivity from geocoded places', () => {
  it('drops unresolved destinations with a warning and keeps the rest', () => {
    const geo: GeoData = {
      projectLngLat: PROJECT_LNGLAT,
      destinations: [dest('Có'), dest('Không có', { lngLat: null }), dest('Cũng có')],
    };
    const r = build(sakuraBrief(), sakuraDraft(), geo);
    const conn = r.spec.scenes.find((s) => s.type === 'connectivity');
    expect(conn?.type === 'connectivity' && conn.destinations.map((d) => d.name)).toEqual([
      'Có',
      'Cũng có',
    ]);
    expect(r.warnings.join(' ')).toContain('Không có');
  });

  it('drops the whole connectivity scene when nothing geocoded', () => {
    const geo: GeoData = {
      projectLngLat: PROJECT_LNGLAT,
      destinations: [dest('A', { lngLat: null }), dest('B', { lngLat: null })],
    };
    const r = build(sakuraBrief(), sakuraDraft(), geo);
    expect(types(r)).not.toContain('connectivity');
    expect(r.warnings.join(' ')).toMatch(/Bỏ scene kết nối/);
  });

  it('omits travelMinutes without data and drops a degenerate route (arc fallback)', () => {
    const geo: GeoData = {
      projectLngLat: PROJECT_LNGLAT,
      destinations: [dest('A', { travelMinutes: undefined, route: [PROJECT_LNGLAT] })],
    };
    const r = build(sakuraBrief(), sakuraDraft(), geo);
    const conn = r.spec.scenes.find((s) => s.type === 'connectivity');
    if (conn?.type !== 'connectivity') throw new Error('x');
    expect(conn.destinations[0]).not.toHaveProperty('travelMinutes');
    expect(conn.destinations[0]).not.toHaveProperty('route');
  });

  it('keeps at most 5 destinations', () => {
    const geo: GeoData = {
      projectLngLat: PROJECT_LNGLAT,
      destinations: Array.from({ length: 8 }, (_, i) => dest(`D${i}`)),
    };
    const r = build(sakuraBrief(), sakuraDraft(), geo);
    const conn = r.spec.scenes.find((s) => s.type === 'connectivity');
    expect(conn?.type === 'connectivity' && conn.destinations).toHaveLength(5);
  });
});

describe('buildVideoSpec: photos, floorplan, icons', () => {
  it('maps photo indexes (dedupe, ignore invalid) and captions with brief fallback', () => {
    const r = build(
      sakuraBrief(),
      draftOf(
        scene('photo_kenburns', { photoIndexes: [1, 1, 7, -1, 0], captions: ['Hồ bơi'] }),
        scene('price_cta'),
      ),
    );
    const ph = r.spec.scenes[0];
    expect(ph).toMatchObject({
      type: 'photo_kenburns',
      assetIds: ['photo-2', 'photo-1'],
      captions: ['Hồ bơi', 'Phòng khách rộng rãi, đón sáng tự nhiên'],
    });
    expect(r.spec.assets.filter((a) => a.kind === 'image')).toHaveLength(2);
  });

  it('shows all photos when the draft indexes are all invalid', () => {
    const r = build(
      sakuraBrief(),
      draftOf(scene('photo_kenburns', { photoIndexes: [9] }), scene('price_cta')),
    );
    expect(r.spec.scenes[0]).toMatchObject({ assetIds: ['photo-1', 'photo-2'] });
  });

  it('only includes the photo assets that are used', () => {
    const r = build(
      sakuraBrief(),
      draftOf(scene('photo_kenburns', { photoIndexes: [1] }), scene('price_cta')),
    );
    expect(r.spec.assets.filter((a) => a.kind === 'image').map((a) => a.id)).toEqual(['photo-2']);
  });

  it('caps photos at 6 and gives the scene enough time', () => {
    const photos = Array.from({ length: 9 }, (_, i) => ({ url: `p${i}.jpg` }));
    const r = build(
      sakuraBrief({ photos }),
      draftOf(scene('photo_kenburns', { durationSec: 4 }), scene('price_cta')),
    );
    const ph = r.spec.scenes[0];
    expect(ph?.type === 'photo_kenburns' && ph.assetIds).toHaveLength(6);
    expect(ph?.durationSec).toBeGreaterThanOrEqual(15);
  });

  it('falls back to floorplan 0 for a bad index; uses a requested valid one', () => {
    const brief = sakuraBrief({
      floorplans: [
        { url: 'a.svg', title: 'A' },
        { url: 'b.svg', title: 'B', areaText: '90 m²' },
      ],
    });
    const bad = build(
      brief,
      draftOf(scene('floorplan_reveal', { floorplanIndex: 5 }), scene('price_cta')),
    );
    expect(bad.spec.scenes[0]).toMatchObject({ assetId: 'floorplan-1', title: 'A' });
    const ok = build(
      brief,
      draftOf(scene('floorplan_reveal', { floorplanIndex: 1 }), scene('price_cta')),
    );
    expect(ok.spec.scenes[0]).toMatchObject({
      assetId: 'floorplan-2',
      title: 'B',
      areaText: '90 m²',
    });
  });

  it('keeps known icon hints and drops unknown ones', () => {
    const r = build(
      sakuraBrief(),
      draftOf(
        scene('amenities_grid', {
          items: ['Hồ bơi', 'Sân tennis', 'Gym', '  Hồ bơi  '],
          iconHints: ['pool', 'tennis', 'DUMBBELL'],
        }),
        scene('price_cta'),
      ),
    );
    const grid = r.spec.scenes[0];
    expect(grid?.type === 'amenities_grid' && grid.items).toEqual([
      { name: 'Hồ bơi', icon: 'pool' },
      { name: 'Sân tennis' },
      { name: 'Gym', icon: 'dumbbell' },
    ]);
    expect(grid?.type === 'amenities_grid' && grid.title).toBe('Tiện ích nội khu');
  });

  it('sorts and de-duplicates radius rings, with a default', () => {
    const r = build(
      sakuraBrief(),
      draftOf(scene('location_highlight', { radiusKm: [5, 1, 1, -2, 3] }), scene('price_cta')),
    );
    expect(r.spec.scenes[0]).toMatchObject({ showRadiusKm: [1, 3, 5] });
    const d = build(
      sakuraBrief(),
      draftOf(scene('location_highlight', { radiusKm: [] }), scene('price_cta')),
    );
    expect(d.spec.scenes[0]).toMatchObject({ showRadiusKm: [1, 3, 5] });
  });
});

describe('buildVideoSpec: ordering and duplicates', () => {
  it('reorders scenes into the narrative arc and drops duplicate kinds', () => {
    const r = build(
      sakuraBrief(),
      draftOf(
        scene('price_cta'),
        scene('connectivity'),
        scene('globe_zoom_in'),
        scene('globe_zoom_in', { label: 'dup' }),
      ),
    );
    expect(types(r)).toEqual(['globe_zoom_in', 'connectivity', 'price_cta']);
    expect(r.warnings.join(' ')).toMatch(/trùng/);
  });

  it('gives unique readable scene ids', () => {
    const ids = build().spec.scenes.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids[0]).toBe('intro-globe');
  });
});

describe('buildVideoSpec: durations and transitions', () => {
  it('clamps absurd durations into the per-kind range', () => {
    const r = build(
      sakuraBrief({ targetDurationSec: 120 }),
      draftOf(
        scene('globe_zoom_in', { durationSec: 0.1 }),
        scene('location_highlight', { durationSec: 500 }),
        scene('price_cta', { durationSec: -3 }),
      ),
    );
    const [a, b, c] = r.spec.scenes;
    expect(a?.durationSec).toBeGreaterThanOrEqual(4);
    expect(b?.durationSec).toBeLessThanOrEqual(10);
    expect(c?.durationSec).toBeGreaterThanOrEqual(5);
  });

  it('scales toward a short target (20 s) and a long one (90 s)', () => {
    const short = build(sakuraBrief({ targetDurationSec: 20 }));
    const long = build(sakuraBrief({ targetDurationSec: 90 }));
    expect(getTotalDurationSec(short.spec)).toBeLessThan(getTotalDurationSec(build().spec));
    expect(getTotalDurationSec(long.spec)).toBeGreaterThan(getTotalDurationSec(build().spec));
    // 20 s is below what 8 scenes need: reported, not hidden
    expect(short.warnings.join(' ')).toMatch(/lệch nhiều/);
  });

  it('hits the target within 10% when it is reachable', () => {
    for (const target of [40, 45, 50, 60]) {
      const total = getTotalDurationSec(build(sakuraBrief({ targetDurationSec: target })).spec);
      expect(Math.abs(total - target) / target).toBeLessThan(0.1);
    }
  });

  it('drops the first scene transition and never emits type none', () => {
    const r = build();
    expect(r.spec.scenes[0]?.transition).toBeUndefined();
    for (const s of r.spec.scenes) expect(s.transition?.type).not.toBe('none');
    const cut = build(
      sakuraBrief(),
      draftOf(
        scene('globe_zoom_in'),
        scene('location_highlight', { transition: 'none' }),
        scene('price_cta'),
      ),
    );
    expect(cut.spec.scenes[1]?.transition).toBeUndefined();
  });

  it('shortens transitions between short scenes so the timeline rules hold', () => {
    // 4 s scenes with 1 s fades: 1+1 >= 4*0.3? forces shorter overlaps
    const r = build(
      sakuraBrief({ targetDurationSec: 20 }),
      draftOf(
        scene('globe_zoom_in', { durationSec: 4 }),
        scene('location_highlight', { durationSec: 6 }),
        scene('price_cta', { durationSec: 5 }),
      ),
    );
    for (const [i, s] of r.spec.scenes.entries()) {
      if (i === 0 || !s.transition) continue;
      const prev = r.spec.scenes[i - 1]!;
      expect(s.transition.durationSec).toBeLessThan(s.durationSec);
      expect(s.transition.durationSec).toBeLessThan(prev.durationSec);
      expect(s.transition.durationSec).toBeLessThanOrEqual(1);
    }
  });

  it('warns about narration that is too long for its scene', () => {
    const long = Array.from({ length: 40 }, () => 'từ').join(' ');
    const r = build(
      sakuraBrief(),
      draftOf(scene('globe_zoom_in', { narration: long }), scene('price_cta')),
    );
    expect(r.warnings.join(' ')).toMatch(/Lời đọc scene intro-globe dài/);
  });

  it('normalizes whitespace in narration', () => {
    const r = build(
      sakuraBrief(),
      draftOf(scene('globe_zoom_in', { narration: '  Xin   chào\n bạn ' }), scene('price_cta')),
    );
    expect(r.spec.scenes[0]?.narration).toBe('Xin chào bạn');
  });
});

describe('buildVideoSpec: formats and brand', () => {
  it('builds 9:16 and 1:1 specs', () => {
    expect(build(sakuraBrief({ aspectRatio: '9:16' })).spec.meta.aspectRatio).toBe('9:16');
    expect(build(sakuraBrief({ aspectRatio: '1:1' })).spec.meta.aspectRatio).toBe('1:1');
  });

  it('defaults brand colors to navy / amber and honors the brief', () => {
    const d = build(sakuraBrief({ brand: undefined }));
    expect(d.spec.brand).toMatchObject({ primaryColor: '#0B3D6B', secondaryColor: '#F2A93B' });
    const c = build(sakuraBrief({ brand: { primaryColor: '#112233', fontFamily: 'Inter' } }));
    expect(c.spec.brand).toMatchObject({
      primaryColor: '#112233',
      secondaryColor: '#F2A93B',
      fontFamily: 'Inter',
    });
  });

  it('falls back to the project name when the draft title is blank', () => {
    const r = build(sakuraBrief(), { ...sakuraDraft(), title: '  ' });
    expect(r.spec.meta.title).toBe('Sakura Riverside');
  });

  it('keeps provided location (no geocoding needed) as the project location', () => {
    const loc: LngLat = [106.7, 10.9];
    const r = build(sakuraBrief(), sakuraDraft(), { ...GEO, projectLngLat: loc });
    expect(r.spec.project.location).toEqual(loc);
  });
});

describe('buildVideoSpec: failure reporting', () => {
  it('returns the issues instead of throwing when there is no scene left', () => {
    const r = buildVideoSpec(sakuraBrief(), draftOf(), GEO);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.issues.some((i) => i.path === 'scenes')).toBe(true);
      expect(r.input.scenes).toEqual([]);
    }
  });

  it('returns issues for invalid brief data that slipped through (bad asset id wiring)', () => {
    const brief = sakuraBrief({ logoUrl: undefined });
    // a draft cannot cause cross-validation errors, but invalid brief URLs would: empty qr is rejected
    const r = buildVideoSpec({ ...brief, hotline: 'x', qrUrl: 'not-a-url' }, sakuraDraft(), GEO);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.some((i) => i.path.endsWith('qrUrl'))).toBe(true);
  });
});

describe('buildVideoSpec: random drafts always give a valid spec', () => {
  // small deterministic PRNG so failures are reproducible
  function rng(seed: number) {
    return () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
  }

  it('is valid for 300 random drafts (random kinds, durations, transitions, targets)', () => {
    const rand = rng(42);
    const transitions = ['none', 'fade', 'slide', 'zoom'] as const;
    for (let n = 0; n < 300; n++) {
      const count = 1 + Math.floor(rand() * 10);
      const scenes: DraftScene[] = Array.from({ length: count }, () =>
        scene(SCENE_KINDS[Math.floor(rand() * SCENE_KINDS.length)] as SceneKind, {
          durationSec: rand() * 30 - 2,
          transition: transitions[Math.floor(rand() * 4)] as DraftScene['transition'],
          narration: rand() < 0.5 ? 'Lời đọc ngắn.' : '',
        }),
      );
      scenes.push(scene('price_cta', { durationSec: 1 + rand() * 20 }));
      const brief = sakuraBrief({ targetDurationSec: 20 + Math.floor(rand() * 100) });
      const r = buildVideoSpec(brief, { title: 'x', scenes }, GEO);
      expect(r.ok, JSON.stringify(r.ok ? [] : r.issues)).toBe(true);
    }
  });
});
