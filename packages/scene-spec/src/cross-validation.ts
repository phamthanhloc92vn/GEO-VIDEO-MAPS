import type { z } from 'zod';

interface SpecShape {
  brand: { logoAssetId?: string | undefined };
  audio?: { voiceoverAssetId?: string | undefined; musicAssetId?: string | undefined } | undefined;
  assets: { id: string }[];
  scenes: {
    id: string;
    durationSec: number;
    transition?: { type: string; durationSec: number } | undefined;
    camera?: { at: number }[] | undefined;
    assetIds?: string[];
    assetId?: string;
    narrationAudio?: { assetId: string; offsetSec: number; durationSec: number } | undefined;
  }[];
}

type Path = (string | number)[];

/** Rules that span several fields. Issue paths point at the offending field. */
export function checkCrossFields(spec: SpecShape, ctx: z.RefinementCtx): void {
  const issue = (path: Path, message: string) => ctx.addIssue({ code: 'custom', path, message });

  const assetIds = new Set<string>();
  spec.assets.forEach((a, i) => {
    if (assetIds.has(a.id)) issue(['assets', i, 'id'], `Duplicate asset id "${a.id}"`);
    assetIds.add(a.id);
  });
  const requireAsset = (id: string | undefined, path: Path) => {
    if (id !== undefined && !assetIds.has(id)) {
      issue(path, `Asset "${id}" is not defined in assets`);
    }
  };

  requireAsset(spec.brand.logoAssetId, ['brand', 'logoAssetId']);
  requireAsset(spec.audio?.voiceoverAssetId, ['audio', 'voiceoverAssetId']);
  requireAsset(spec.audio?.musicAssetId, ['audio', 'musicAssetId']);

  const sceneIds = new Set<string>();
  spec.scenes.forEach((scene, i) => {
    const at: Path = ['scenes', i];
    if (sceneIds.has(scene.id)) issue([...at, 'id'], `Duplicate scene id "${scene.id}"`);
    sceneIds.add(scene.id);

    requireAsset(scene.assetId, [...at, 'assetId']);
    scene.assetIds?.forEach((id, j) => requireAsset(id, [...at, 'assetIds', j]));

    const na = scene.narrationAudio;
    if (na) {
      requireAsset(na.assetId, [...at, 'narrationAudio', 'assetId']);
      if (na.offsetSec + na.durationSec > scene.durationSec + 1e-6) {
        issue(
          [...at, 'narrationAudio', 'durationSec'],
          'Narration audio must end before its scene ends (offsetSec + durationSec <= scene.durationSec)',
        );
      }
    }

    scene.camera?.forEach((kf, j, all) => {
      const prev = all[j - 1];
      if (prev && kf.at < prev.at) {
        issue([...at, 'camera', j, 'at'], 'Camera keyframes must be sorted by "at" ascending');
      }
    });

    const t = scene.transition;
    if (t && t.durationSec >= scene.durationSec) {
      issue([...at, 'transition', 'durationSec'], 'Transition must be shorter than its scene');
    }
    const prevScene = spec.scenes[i - 1];
    if (t && prevScene && t.durationSec >= prevScene.durationSec) {
      issue(
        [...at, 'transition', 'durationSec'],
        'Transition must be shorter than the previous scene it overlaps',
      );
    }

    // Incoming + outgoing overlaps must fit inside the scene, otherwise three
    // scenes would be on screen at once (see getSceneTimeline).
    const nextScene = spec.scenes[i + 1];
    const incoming = i > 0 ? overlapOf(scene.transition) : 0;
    const outgoing = nextScene ? overlapOf(nextScene.transition) : 0;
    if (incoming > 0 && outgoing > 0 && incoming + outgoing >= scene.durationSec) {
      issue(
        [...at, 'durationSec'],
        'Scene is too short for its incoming and outgoing transitions combined',
      );
    }
  });
}

function overlapOf(t: { type?: string; durationSec: number } | undefined): number {
  return t && t.type !== 'none' ? t.durationSec : 0;
}
