import qrcode from 'qrcode-generator';

export type QrErrorCorrection = 'L' | 'M' | 'Q' | 'H';

/**
 * QR code as a square boolean matrix (true = dark module), using `qrcode-generator` (MIT).
 * Version is picked automatically (type 0), UTF-8 safe for URLs with non-ASCII characters.
 */
export function createQrMatrix(
  text: string,
  errorCorrection: QrErrorCorrection = 'M',
): boolean[][] {
  const qr = qrcode(0, errorCorrection);
  qr.addData(text, 'Byte');
  qr.make();
  const size = qr.getModuleCount();
  return Array.from({ length: size }, (_, r) =>
    Array.from({ length: size }, (_, c) => qr.isDark(r, c)),
  );
}

/**
 * One SVG path (`d`) for all dark modules: horizontal runs become `M x y h len v1 h-len z`.
 * Coordinates are in module units, so use `viewBox="-q -q size+2q size+2q"` for a quiet zone q.
 */
export function qrToPathD(matrix: boolean[][]): string {
  const parts: string[] = [];
  matrix.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (!row[x]) {
        x++;
        continue;
      }
      let end = x;
      while (end < row.length && row[end]) end++;
      parts.push(`M${x} ${y}h${end - x}v1h${x - end}z`);
      x = end;
    }
  });
  return parts.join('');
}

/** "https://example.com/a/b?x=1" -> "example.com/a/b" (caption under the QR code). */
export function displayUrl(url: string): string {
  return url
    .replace(/^https?:\/\//i, '')
    .replace(/[?#].*$/, '')
    .replace(/\/$/, '');
}
