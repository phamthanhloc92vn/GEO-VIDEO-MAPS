import { getSceneTimeline, getTotalDurationSec } from '@geovideo/scene-spec';
import type { GenerateResult } from './generate.js';

const SCENE_LABELS: Record<string, string> = {
  globe_zoom_in: 'Địa cầu',
  location_highlight: 'Vị trí',
  connectivity: 'Kết nối',
  amenities_grid: 'Tiện ích',
  photo_kenburns: 'Hình ảnh',
  floorplan_reveal: 'Mặt bằng',
  progress_timeline: 'Tiến độ',
  price_cta: 'Liên hệ',
};

const fmt = (n: number): string => n.toLocaleString('vi-VN');

/** Short Vietnamese summary of a generated script: scenes, durations, narration, token usage. */
export function formatSummary(result: GenerateResult): string {
  const { spec } = result;
  const timeline = getSceneTimeline(spec);
  const lines: string[] = [];
  lines.push(`Kịch bản: ${spec.meta.title}`);
  lines.push(
    `${spec.scenes.length} scene, ${getTotalDurationSec(spec).toFixed(1)} giây, ${spec.meta.aspectRatio}`,
  );
  lines.push(
    `Vị trí dự án: ${result.project.lngLat[1].toFixed(5)}, ${result.project.lngLat[0].toFixed(5)}` +
      (result.project.geocoded ? ' (tra từ địa chỉ)' : ' (cho sẵn)'),
  );
  lines.push('');
  spec.scenes.forEach((scene, i) => {
    const t = timeline[i];
    const label = SCENE_LABELS[scene.type] ?? scene.type;
    lines.push(
      `${String(i + 1).padStart(2)}. ${label.padEnd(9)} ${scene.durationSec.toFixed(1).padStart(4)} giây` +
        (t ? `  [${t.startSec.toFixed(1)}-${t.endSec.toFixed(1)}]` : ''),
    );
    if (scene.narration) lines.push(`      "${scene.narration}"`);
  });
  if (result.destinations.length) {
    lines.push('');
    lines.push('Tiện ích kết nối:');
    for (const d of result.destinations) {
      lines.push(
        d.lngLat
          ? `  - ${d.name}: ${d.lngLat[1].toFixed(4)}, ${d.lngLat[0].toFixed(4)}` +
              (d.travelMinutes ? `, ${d.travelMinutes} phút` : '') +
              (d.hasRoute ? '' : ' (không có đường đi: vẽ cung cong)')
          : `  - ${d.name}: KHÔNG tìm thấy (đã bỏ)`,
      );
    }
  }
  if (result.warnings.length) {
    lines.push('');
    lines.push('Cảnh báo:');
    for (const w of result.warnings) lines.push(`  - ${w}`);
  }
  lines.push('');
  if (result.claudeCalls > 0) {
    const u = result.usage;
    lines.push(
      `Claude (${result.model}, ${result.claudeCalls} lần gọi): ` +
        `${fmt(u.inputTokens)} token vào, ${fmt(u.outputTokens)} token ra` +
        (u.cacheReadInputTokens || u.cacheCreationInputTokens
          ? `, cache: ghi ${fmt(u.cacheCreationInputTokens)} / đọc ${fmt(u.cacheReadInputTokens)}`
          : ''),
    );
  } else {
    lines.push('Không gọi Claude (dùng bản nháp có sẵn).');
  }
  return lines.join('\n');
}
