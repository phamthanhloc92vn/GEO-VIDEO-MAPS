import type { Meta } from './video-spec.js';

/** Short-edge length in pixels per resolution label. */
const SHORT_EDGE = { '720p': 720, '1080p': 1080, '4k': 2160 } as const;

/**
 * Output pixel size. The resolution label names the short edge:
 * 1080p 16:9 = 1920x1080, 9:16 = 1080x1920, 1:1 = 1080x1080 (720p / 4k scale).
 */
export function resolveDimensions(meta: Pick<Meta, 'aspectRatio' | 'resolution'>): {
  width: number;
  height: number;
} {
  const s = SHORT_EDGE[meta.resolution];
  switch (meta.aspectRatio) {
    case '16:9':
      return { width: (s * 16) / 9, height: s };
    case '9:16':
      return { width: s, height: (s * 16) / 9 };
    case '1:1':
      return { width: s, height: s };
  }
}
