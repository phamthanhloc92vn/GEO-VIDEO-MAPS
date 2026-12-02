import { existsSync } from 'node:fs';
import { exampleSpec, parseVideoSpec } from '@geovideo/scene-spec';
import type { VideoSpec } from '@geovideo/scene-spec';
import { DEFAULT_PIPER_DIR, resolvePiperPaths } from '@geovideo/voiceover';

/** Windows Piper from `npm run setup:piper` (the Linux build is never downloaded here). */
export const piperPaths = resolvePiperPaths();
export const hasPiper =
  existsSync(piperPaths.piperPath) &&
  existsSync(piperPaths.modelPath) &&
  existsSync(piperPaths.configPath);
export { DEFAULT_PIPER_DIR };

/** The example video cut down to two narrated scenes: keeps real Piper runs short. */
export function smallSpec(): VideoSpec {
  const keep = new Set(['globe', 'cta']);
  const scenes = exampleSpec.scenes.filter((s) => keep.has(s.id));
  if (scenes.length !== 2) {
    // fall back to the first and last scene when ids differ
    scenes.splice(0, scenes.length, exampleSpec.scenes[0]!, exampleSpec.scenes.at(-1)!);
  }
  const spec = {
    ...exampleSpec,
    scenes: scenes.map((s) => ({ ...s, narration: s.narration ?? 'Xin chào các bạn.' })),
  };
  const parsed = parseVideoSpec(spec);
  if (!parsed.success) throw new Error(JSON.stringify(parsed.errors));
  return parsed.data;
}
