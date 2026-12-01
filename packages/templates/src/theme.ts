import { loadFont } from '@remotion/google-fonts/BeVietnamPro';
import type { VideoSpec } from '@geovideo/scene-spec';

let loadedFamily: string | null = null;

/**
 * Loads "Be Vietnam Pro" (Vietnamese-safe) from Google Fonts. Idempotent; loadFont blocks the
 * render (delayRender) until the font files are ready. Call from component bodies, not at import
 * time, so that modules stay importable in plain Node (tests).
 */
export function loadBrandFont(): string {
  if (loadedFamily === null) {
    loadedFamily = loadFont('normal', {
      weights: ['400', '600', '700', '800'],
      subsets: ['vietnamese', 'latin', 'latin-ext'],
    }).fontFamily;
  }
  return `${loadedFamily}, 'Segoe UI', Arial, sans-serif`;
}

export interface Theme {
  primary: string;
  secondary: string;
  fontFamily: string;
}

export function useTheme(spec: VideoSpec): Theme {
  return {
    primary: spec.brand.primaryColor,
    secondary: spec.brand.secondaryColor,
    fontFamily: loadBrandFont(),
  };
}
