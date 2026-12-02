import { readFile } from 'node:fs/promises';
import { exampleSpec } from '@geovideo/scene-spec';
import type { VideoSpec } from '@geovideo/scene-spec';
import { SpecLoadError } from './errors.js';

export const EXAMPLE_KEYWORD = 'example';
export const GLOBE_ONLY_COMPOSITION = 'GlobeZoomOnly';
export const GLOBE_ONLY_SECONDS = 8;
export const LOCATION_ONLY_COMPOSITION = 'LocationOnly';
export const CONNECTIVITY_ONLY_COMPOSITION = 'ConnectivityOnly';

/**
 * Loads a spec for the CLI. "example" returns the built-in example; anything else is a path to a
 * JSON file. Returns `unknown` on purpose: renderVideo validates.
 */
export async function loadSpecSource(source: string): Promise<unknown> {
  if (source === EXAMPLE_KEYWORD) return exampleSpec;
  let text: string;
  try {
    text = await readFile(source, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    throw new SpecLoadError(
      code === 'ENOENT'
        ? `Spec file not found: ${source}`
        : `Cannot read spec file ${source}: ${(error as Error).message}`,
    );
  }
  try {
    return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch (error) {
    throw new SpecLoadError(`Spec file ${source} is not valid JSON: ${(error as Error).message}`);
  }
}

/** The same 8s globe-only spec the studio's `GlobeZoomOnly` composition uses by default. */
export function makeGlobeOnlySpec(spec: VideoSpec = exampleSpec): VideoSpec {
  const globe = spec.scenes.find((s) => s.type === 'globe_zoom_in');
  if (!globe) throw new Error('Spec has no globe_zoom_in scene');
  return { ...spec, scenes: [{ ...globe, durationSec: GLOBE_ONLY_SECONDS }] };
}

/** The location_highlight scene alone at its own duration (what `LocationOnly` renders). */
export function makeLocationOnlySpec(spec: VideoSpec = exampleSpec): VideoSpec {
  const location = spec.scenes.find((s) => s.type === 'location_highlight');
  if (!location) throw new Error('Spec has no location_highlight scene');
  const alone = { ...location };
  delete alone.transition; // a lone scene has nothing to overlap with
  return { ...spec, scenes: [alone] };
}

/** The connectivity scene alone at its own duration (what `ConnectivityOnly` renders). */
export function makeConnectivityOnlySpec(spec: VideoSpec = exampleSpec): VideoSpec {
  const connectivity = spec.scenes.find((s) => s.type === 'connectivity');
  if (!connectivity) throw new Error('Spec has no connectivity scene');
  const alone = { ...connectivity };
  delete alone.transition; // a lone scene has nothing to overlap with
  return { ...spec, scenes: [alone] };
}
