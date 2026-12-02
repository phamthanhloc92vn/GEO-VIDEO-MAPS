export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}

/** 83 -> "1:23" ; 7.5 -> "0:08" (rounded up to whole seconds only for display). */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** "45,5 giây" / "1 phút 12 giây". */
export function formatDuration(seconds: number): string {
  const total = Math.round(seconds * 10) / 10;
  if (total < 60) return `${String(total).replace('.', ',')} giây`;
  const m = Math.floor(total / 60);
  const s = Math.round(total - m * 60);
  return s === 0 ? `${m} phút` : `${m} phút ${s} giây`;
}

const rtf = new Intl.RelativeTimeFormat('vi', { numeric: 'auto' });

/** "5 phút trước", "hôm qua", or the date for old items. */
export function formatRelative(ms: number, now = Date.now()): string {
  const diff = ms - now;
  const abs = Math.abs(diff);
  if (abs < 45_000) return 'vừa xong';
  if (abs < 3_600_000) return rtf.format(Math.round(diff / 60_000), 'minute');
  if (abs < 86_400_000) return rtf.format(Math.round(diff / 3_600_000), 'hour');
  if (abs < 7 * 86_400_000) return rtf.format(Math.round(diff / 86_400_000), 'day');
  return new Date(ms).toLocaleDateString('vi-VN');
}

export function formatDateTime(ms: number): string {
  return new Date(ms).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
}
