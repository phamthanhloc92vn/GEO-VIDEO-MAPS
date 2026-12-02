import { parseVideoSpec } from '@geovideo/scene-spec';
import type { SpecError, VideoSpec } from '@geovideo/scene-spec';
import { sceneTypeInfo } from './spec-edit.js';
import { narrationStats } from './narration.js';

export interface SpecIssue {
  /** Dotted path from the schema, e.g. "scenes.2.target.0". */
  path: string;
  /** Vietnamese, plain language. */
  message: string;
  /** The schema's original (English) message, for support. */
  raw: string;
  /** Human place: "Scene 3 (Kết nối tiện ích) › target". */
  where: string;
  /** Scene id when the issue belongs to a scene. */
  sceneId?: string;
}

export interface SpecWarning {
  sceneId?: string;
  message: string;
}

export type SpecCheck =
  | { ok: true; spec: VideoSpec; warnings: SpecWarning[] }
  | { ok: false; issues: SpecIssue[]; warnings: SpecWarning[] };

const FIELD_NAMES: Record<string, string> = {
  id: 'mã scene',
  type: 'loại scene',
  durationSec: 'thời lượng',
  transition: 'chuyển cảnh',
  narration: 'lời đọc',
  narrationAudio: 'file giọng đọc',
  target: 'điểm đến',
  label: 'nhãn',
  camera: 'camera',
  center: 'tâm bản đồ',
  zoom: 'mức zoom',
  boundary: 'ranh giới',
  pinLabel: 'tên trên ghim',
  showRadiusKm: 'vòng bán kính',
  origin: 'điểm xuất phát',
  destinations: 'điểm đến',
  title: 'tiêu đề',
  items: 'danh sách tiện ích',
  assetIds: 'ảnh',
  assetId: 'ảnh',
  captions: 'chú thích',
  areaText: 'diện tích',
  headline: 'tiêu đề',
  priceText: 'giá',
  hotline: 'hotline',
  qrUrl: 'đường dẫn mã QR',
  milestones: 'mốc tiến độ',
  name: 'tên',
  location: 'vị trí',
  category: 'loại',
  mode: 'phương tiện',
  travelMinutes: 'số phút',
  route: 'đường đi',
  date: 'ngày',
  done: 'đã xong',
  icon: 'biểu tượng',
  aspectRatio: 'tỉ lệ khung hình',
  fps: 'số khung hình/giây',
  resolution: 'độ phân giải',
  language: 'ngôn ngữ',
  primaryColor: 'màu chính',
  secondaryColor: 'màu phụ',
  fontFamily: 'phông chữ',
  logoAssetId: 'logo',
  musicAssetId: 'nhạc nền',
  musicVolume: 'âm lượng nhạc',
  voice: 'giọng đọc',
  subtitles: 'phụ đề',
  address: 'địa chỉ',
  developer: 'chủ đầu tư',
  assets: 'tài nguyên',
  scenes: 'danh sách scene',
  meta: 'thông tin chung',
  project: 'dự án',
  brand: 'thương hiệu',
  audio: 'âm thanh',
  version: 'phiên bản',
};

const fieldName = (key: string): string => FIELD_NAMES[key] ?? key;

/** "scenes.2.target.0" -> "Scene 3 (Kết nối tiện ích) › điểm đến [1]" (needs the spec for scene names). */
export function describePath(path: string, spec: unknown): { where: string; sceneId?: string } {
  const parts = path === '(root)' ? [] : path.split('.');
  if (parts.length === 0) return { where: 'Toàn bộ file' };
  const tail = (from: number): string =>
    parts
      .slice(from)
      .map((p) => (/^\d+$/.test(p) ? `[${Number(p) + 1}]` : `› ${fieldName(p)}`))
      .join(' ')
      .replace(/^› /, '')
      .replace(/ \[/g, ' [');
  if (parts[0] === 'scenes' && parts[1] !== undefined && /^\d+$/.test(parts[1])) {
    const i = Number(parts[1]);
    const scenes = (spec as { scenes?: { id?: unknown; type?: unknown }[] } | null)?.scenes;
    const scene = Array.isArray(scenes) ? scenes[i] : undefined;
    const type = typeof scene?.type === 'string' ? scene.type : '';
    const known = type ? sceneTypeInfo(type as never) : undefined;
    const label = known && known.type === type ? ` (${known.label})` : '';
    const rest = tail(2);
    const sceneId = typeof scene?.id === 'string' ? scene.id : undefined;
    return {
      where: `Scene ${i + 1}${label}${rest ? ` › ${rest}` : ''}`,
      ...(sceneId ? { sceneId } : {}),
    };
  }
  return { where: tail(0) };
}

const NUM = String.raw`(-?\d+(?:\.\d+)?)`;

/** Turns the schema's English messages into plain Vietnamese (unknown messages are kept as they are). */
export function translateMessage(raw: string): string {
  let m: RegExpExecArray | null;
  if ((m = new RegExp(String.raw`Too small: expected number to be >=?\s*${NUM}`).exec(raw))) {
    return `Giá trị quá nhỏ (tối thiểu ${m[1]}).`;
  }
  if ((m = new RegExp(String.raw`Too big: expected number to be <=?\s*${NUM}`).exec(raw))) {
    return `Giá trị quá lớn (tối đa ${m[1]}).`;
  }
  if ((m = /Too small: expected (?:array|string) to have >=(\d+)/.exec(raw))) {
    return `Cần ít nhất ${m[1]} mục.`;
  }
  if (/expected (string|number|boolean|array|object), received undefined/.test(raw)) {
    return 'Thiếu thông tin bắt buộc.';
  }
  if ((m = /expected (string|number|boolean|array|object), received (\w+)/.exec(raw))) {
    const names: Record<string, string> = {
      string: 'chữ',
      number: 'số',
      boolean: 'đúng/sai',
      array: 'danh sách',
      object: 'nhóm dữ liệu',
    };
    return `Sai kiểu dữ liệu: cần ${names[m[1] ?? ''] ?? m[1]}.`;
  }
  if (/Invalid option: expected one of/.test(raw)) {
    return `Giá trị không nằm trong các lựa chọn cho phép (${raw.replace(/^.*one of /, '')}).`;
  }
  if (/Unrecognized key/.test(raw))
    return `Có trường không được hỗ trợ: ${raw.replace(/^.*?: /, '')}.`;
  if (/Expected hex color/.test(raw)) return 'Màu phải có dạng #RRGGBB, ví dụ #0B3D6B.';
  if (/Invalid URL/i.test(raw)) return 'Đường dẫn không hợp lệ (cần dạng https://...).';
  if (/Invalid ISO date/i.test(raw)) return 'Ngày không hợp lệ (cần dạng năm-tháng-ngày).';
  if ((m = /Duplicate scene id "(.+)"/.exec(raw))) return `Trùng mã scene "${m[1]}".`;
  if ((m = /Duplicate asset id "(.+)"/.exec(raw))) return `Trùng mã tài nguyên "${m[1]}".`;
  if ((m = /Asset "(.+)" is not defined in assets/.exec(raw))) {
    return `Tài nguyên "${m[1]}" chưa có trong danh sách tài nguyên của video.`;
  }
  if (/Transition must be shorter than its scene/.test(raw)) {
    return 'Chuyển cảnh phải ngắn hơn chính scene này.';
  }
  if (/shorter than the previous scene/.test(raw)) {
    return 'Chuyển cảnh phải ngắn hơn scene đứng trước nó.';
  }
  if (/too short for its incoming and outgoing transitions/.test(raw)) {
    return 'Scene quá ngắn so với hai hiệu ứng chuyển cảnh vào và ra. Kéo dài scene hoặc rút ngắn chuyển cảnh.';
  }
  if (/Narration audio must end before/.test(raw)) {
    return 'File giọng đọc dài hơn scene. Sửa lời đọc hoặc kéo dài scene.';
  }
  if (/Camera keyframes must be sorted/.test(raw))
    return 'Các mốc camera phải xếp theo thứ tự tăng dần.';
  if (/needs at least 4 positions/.test(raw)) return 'Ranh giới cần ít nhất 4 điểm.';
  if (/Ring must be closed/.test(raw)) return 'Ranh giới phải khép kín (điểm cuối trùng điểm đầu).';
  if (/needs at least 2 positions/.test(raw)) return 'Đường đi cần ít nhất 2 điểm.';
  return raw;
}

function toIssue(e: SpecError, spec: unknown): SpecIssue {
  const where = describePath(e.path, spec);
  return {
    path: e.path,
    raw: e.message,
    message: translateMessage(e.message),
    where: where.where,
    ...(where.sceneId ? { sceneId: where.sceneId } : {}),
  };
}

/** Soft problems that do not stop a render: narration too fast, no narration anywhere... */
export function collectWarnings(spec: VideoSpec): SpecWarning[] {
  const out: SpecWarning[] = [];
  spec.scenes.forEach((scene, i) => {
    const s = narrationStats(scene.narration, scene.durationSec);
    if (s.level === 'over' || s.level === 'tight') {
      out.push({
        sceneId: scene.id,
        message: `Scene ${i + 1}: lời đọc ${s.words} từ trong ${scene.durationSec} giây (${String(s.wordsPerSec).replace('.', ',')} từ/giây), nên không quá 2,5 từ/giây.`,
      });
    }
  });
  const placeholders = spec.assets.filter((a) => /^sample\//.test(a.url));
  if (placeholders.length > 0) {
    out.push({
      message: `${placeholders.length} tài nguyên đang dùng ảnh/nhạc mẫu (sample/...). Tải ảnh thật lên rồi thay vào scene.`,
    });
  }
  return out;
}

/** Full client-side check of a spec value (the same schema the API uses). */
export function checkSpec(input: unknown): SpecCheck {
  const result = parseVideoSpec(input);
  if (!result.success) {
    return {
      ok: false,
      issues: result.errors.map((e) => toIssue(e, input)),
      warnings: [],
    };
  }
  return { ok: true, spec: result.data, warnings: collectWarnings(result.data) };
}

/** Issues the API reported (`error.details.issues[{path,message}]`) in the same shape. */
export function issuesFromApi(details: unknown, spec: unknown): SpecIssue[] {
  const list = (details as { issues?: unknown } | null | undefined)?.issues;
  if (!Array.isArray(list)) return [];
  return list
    .filter((i): i is { path: string; message: string } =>
      Boolean(i && typeof i.path === 'string' && typeof i.message === 'string'),
    )
    .map((i) => toIssue(i, spec));
}

export interface ImportResult {
  ok: boolean;
  spec?: VideoSpec;
  /** Fatal problem with the text itself (not JSON). */
  parseError?: string;
  issues: SpecIssue[];
  warnings: SpecWarning[];
}

/** Unwraps what Claude / the MCP server may hand over: `{ spec }`, `{ project: { spec } }` or the spec itself. */
export function unwrapSpec(value: unknown): unknown {
  let v = value;
  for (let depth = 0; depth < 3; depth++) {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return v;
    const o = v as Record<string, unknown>;
    if ('version' in o && 'scenes' in o) return v;
    if (typeof o['spec'] === 'object' && o['spec'] !== null) v = o['spec'];
    else if (
      typeof o['project'] === 'object' &&
      o['project'] !== null &&
      'spec' in (o['project'] as object)
    ) {
      v = (o['project'] as Record<string, unknown>)['spec'];
    } else return v;
  }
  return v;
}

/** Parses pasted / uploaded text as a VideoSpec and reports every problem with its place. */
export function importSpecText(text: string): ImportResult {
  const trimmed = text.replace(/^\uFEFF/, '').trim();
  if (trimmed === '') {
    return {
      ok: false,
      parseError: 'Chưa có nội dung. Dán JSON hoặc chọn file .json.',
      issues: [],
      warnings: [],
    };
  }
  let value: unknown;
  try {
    value = JSON.parse(trimmed);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      parseError: `Không đọc được JSON: ${msg}`,
      issues: [],
      warnings: [],
    };
  }
  const check = checkSpec(unwrapSpec(value));
  if (check.ok) return { ok: true, spec: check.spec, issues: [], warnings: check.warnings };
  return { ok: false, issues: check.issues, warnings: [] };
}
