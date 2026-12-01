import { Fragment } from 'react';
import type { ComponentType } from 'react';
import { TransitionSeries, linearTiming } from '@remotion/transitions';
import { AbsoluteFill } from 'remotion';
import type { Scene, VideoSpec } from '@geovideo/scene-spec';
import { getSceneFrames } from './metadata.js';
import { sceneComponents } from './scenes/registry.js';
import type { SceneProps } from './scenes/types.js';
import { createPresentation, getTransitionKind } from './transitions.js';

export type VideoCompositionProps = {
  spec: VideoSpec;
  /** Optional basemap style override (see map-config.ts). */
  mapStyleUrl?: string;
  /** URL where the host serves maplibre-gl-worker.mjs (required by MapLibre v6). */
  mapWorkerUrl?: string;
};

function SceneRenderer(props: SceneProps & { scene: Scene }) {
  // The registry is keyed by scene.type; the cast is safe because scene and component match by key.
  const Component = sceneComponents[props.scene.type] as ComponentType<SceneProps>;
  return <Component {...props} />;
}

/**
 * Whole video: scenes in a TransitionSeries whose overlaps are derived from `getSceneTimeline`
 * (see getSceneFrames), so frame positions match the spec's timeline exactly.
 */
export function VideoComposition({ spec, mapStyleUrl, mapWorkerUrl }: VideoCompositionProps) {
  const frames = getSceneFrames(spec);
  return (
    <AbsoluteFill style={{ backgroundColor: '#000' }}>
      <TransitionSeries>
        {spec.scenes.map((scene, i) => {
          const f = frames[i];
          if (!f) return null;
          const kind = f.transitionIn ? getTransitionKind(scene.transition) : null;
          return (
            <Fragment key={scene.id}>
              {f.transitionIn && kind ? (
                <TransitionSeries.Transition
                  presentation={createPresentation(kind)}
                  timing={linearTiming({ durationInFrames: f.transitionIn.durationInFrames })}
                />
              ) : null}
              <TransitionSeries.Sequence durationInFrames={f.durationInFrames}>
                <SceneRenderer
                  scene={scene}
                  spec={spec}
                  durationInFrames={f.durationInFrames}
                  {...(mapStyleUrl ? { mapStyleUrl } : {})}
                  {...(mapWorkerUrl ? { mapWorkerUrl } : {})}
                />
              </TransitionSeries.Sequence>
            </Fragment>
          );
        })}
      </TransitionSeries>
    </AbsoluteFill>
  );
}
