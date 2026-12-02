/**
 * Saves a (signed, cross-origin) file with a proper name. A plain `<a download>` is ignored for
 * cross-origin urls, so the file is fetched as a blob first; if that fails (CORS, memory) the url is
 * opened in a new tab instead.
 */
export async function downloadUrl(url: string, fileName: string): Promise<'saved' | 'opened'> {
  try {
    const res = await fetch(url, { credentials: 'omit' });
    if (!res.ok) throw new Error(String(res.status));
    const blob = await res.blob();
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = fileName;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 60_000);
    return 'saved';
  } catch {
    window.open(url, '_blank', 'noopener');
    return 'opened';
  }
}

/** "Sakura Riverside - Căn hộ mẫu" -> "sakura-riverside-can-ho-mau" */
export function fileSafeName(text: string): string {
  const s = text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return s.slice(0, 60) || 'video';
}
