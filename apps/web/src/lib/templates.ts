import { exampleSpec } from '@geovideo/scene-spec';
import type { LngLat, Scene, VideoSpec } from '@geovideo/scene-spec';
import { normalizeTransitions, offsetLngLat, relocateSpec } from './spec-edit.js';

/** Fields a person fills in to start from the example video. */
export interface TemplateInput {
  name: string;
  address: string;
  priceText?: string;
  hotline?: string;
  developer?: string;
  /** Project location; omitted = keep the example's (Thủ Đức). */
  location?: LngLat;
}

export interface TemplateResult {
  spec: VideoSpec;
  /** Things the person still has to do after creating (shown in the editor). */
  notices: string[];
}

/** "Xa lộ Hà Nội, phường Linh Trung, TP. Thủ Đức, TP. Hồ Chí Minh" -> "TP. Thủ Đức, TP. Hồ Chí Minh" */
export function shortPlace(address: string): string {
  const parts = address
    .split(',')
    .map((p) => p.trim())
    // postal codes and the country are noise in a video label
    .filter((p) => p !== '' && !/^\d{4,6}$/.test(p) && !/^vi[eệ]t\s*nam$/i.test(p));
  return parts.slice(-2).join(', ') || address.trim();
}

const sameLocation = (a: LngLat, b: LngLat) =>
  Math.abs(a[0] - b[0]) < 1e-5 && Math.abs(a[1] - b[1]) < 1e-5;

/** Replaces every string of the example that names the example project / address / price / hotline. */
function swapTexts(value: unknown, swaps: [string, string][]): unknown {
  if (typeof value === 'string') {
    let out = value;
    for (const [from, to] of swaps) if (from) out = out.split(from).join(to);
    return out;
  }
  if (Array.isArray(value)) return value.map((v) => swapTexts(v, swaps));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, swapTexts(v, swaps)]));
  }
  return value;
}

/** Neutral destinations for a project that is not in Thủ Đức: names only, no coordinates of the example. */
const GENERIC_DESTINATIONS: {
  name: string;
  category: 'school' | 'hospital' | 'mall' | 'airport' | 'metro' | 'highway' | 'park' | 'other';
  mode: 'drive' | 'walk' | 'metro';
  offset: [number, number];
}[] = [
  { name: 'Trường học gần nhất', category: 'school', mode: 'walk', offset: [0.006, 0.004] },
  { name: 'Bệnh viện gần nhất', category: 'hospital', mode: 'drive', offset: [-0.018, 0.012] },
  { name: 'Trung tâm thương mại', category: 'mall', mode: 'drive', offset: [0.024, -0.01] },
  { name: 'Sân bay', category: 'airport', mode: 'drive', offset: [-0.06, 0.03] },
];

/** The "example video" with the project's own name, address, price, hotline and (optionally) place. */
export function buildFromTemplate(input: TemplateInput): TemplateResult {
  const ex = exampleSpec;
  const name = input.name.trim();
  const address = input.address.trim();
  const notices: string[] = [];
  const swaps: [string, string][] = [
    [ex.project.name, name],
    [ex.project.address ?? '', address || ex.project.address || ''],
    [ex.project.priceText ?? '', input.priceText?.trim() || ''],
    [ex.project.hotline ?? '', input.hotline?.trim() || ''],
    [ex.project.developer ?? '', input.developer?.trim() || ''],
    ['Thủ Đức, TP. Hồ Chí Minh', address ? shortPlace(address) : 'Thủ Đức, TP. Hồ Chí Minh'],
  ];
  let spec = swapTexts(structuredClone(ex), swaps) as VideoSpec;
  spec.meta.title = name;
  if (spec.audio) {
    // respellings were written for the sample's name
    const audio = { ...spec.audio };
    delete audio.pronunciations;
    spec = { ...spec, audio };
  }
  const project: Record<string, unknown> = { ...spec.project, name };
  for (const [key, value] of [
    ['address', address],
    ['priceText', input.priceText?.trim()],
    ['hotline', input.hotline?.trim()],
    ['developer', input.developer?.trim()],
  ] as const) {
    if (value) project[key] = value;
    else delete project[key];
  }
  spec = { ...spec, project: project as VideoSpec['project'] };

  // narration written for the Thủ Đức sample is replaced with sentences true for any project
  spec.scenes = spec.scenes.map((scene): Scene => {
    const say = (narration: string) => ({ ...scene, narration }) as Scene;
    switch (scene.type) {
      case 'globe_zoom_in':
        return say(`Chào mừng bạn đến với ${name}.`);
      case 'location_highlight':
        return say(
          address ? `${name} tọa lạc tại ${shortPlace(address)}.` : `${name} có vị trí thuận lợi.`,
        );
      case 'connectivity':
        return say('Từ dự án, bạn dễ dàng di chuyển tới các tiện ích xung quanh.');
      case 'photo_kenburns':
        return {
          ...say('Không gian sống tiện nghi, thoáng đãng cho cả gia đình.'),
          captions: ['Không gian sống', 'Tiện ích dự án'],
        } as Scene;
      case 'floorplan_reveal': {
        const copy: Record<string, unknown> = {
          ...say('Mặt bằng được bố trí thông minh, tối ưu từng góc nhỏ.'),
        };
        delete copy['areaText'];
        return copy as Scene;
      }
      case 'progress_timeline':
        return say('Tiến độ dự án được cập nhật theo từng mốc quan trọng.');
      case 'price_cta': {
        const price = input.priceText?.trim();
        const copy: Record<string, unknown> = {
          ...say(
            price
              ? `${name}, ${price}. Liên hệ ngay để nhận thông tin chi tiết.`
              : `Liên hệ ngay để nhận thông tin chi tiết về ${name}.`,
          ),
          headline: `Sở hữu ${name} ngay hôm nay`,
        };
        delete copy['qrUrl']; // the sample address is fictional
        if (!price) delete copy['priceText'];
        if (!input.hotline?.trim()) delete copy['hotline'];
        return copy as Scene;
      }
      default:
        return scene;
    }
  });

  if (input.location && !sameLocation(input.location, ex.project.location)) {
    spec = relocateSpec(spec, input.location);
    spec.scenes = spec.scenes.map((scene): Scene => {
      if (scene.type !== 'connectivity') return scene;
      return {
        ...scene,
        destinations: GENERIC_DESTINATIONS.map((d) => ({
          name: d.name,
          location: offsetLngLat(input.location as LngLat, d.offset[0], d.offset[1]),
          category: d.category,
          mode: d.mode,
        })),
      };
    });
    notices.push(
      'Các điểm đến ở scene "Kết nối tiện ích" chỉ là gợi ý đặt quanh dự án. Hãy đổi tên, chọn đúng vị trí trên bản đồ rồi bấm "Lấy đường đi".',
    );
    notices.push('Ranh giới dự án đang là hình mẫu: chỉnh lại nếu cần.');
  } else {
    notices.push('Đang dùng vị trí mẫu (Thủ Đức). Chọn vị trí thật của dự án ở tab "Dự án".');
  }
  notices.push(
    'Ảnh, mặt bằng và nhạc đang là tệp mẫu. Tải ảnh thật lên ở tab "Tài nguyên" rồi chọn vào từng scene.',
  );
  return { spec: normalizeTransitions(spec), notices };
}
