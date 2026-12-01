import { Composition, staticFile } from 'remotion';
import { exampleSpec } from '@geovideo/scene-spec';
import type { VideoSpec } from '@geovideo/scene-spec';
import {
  GlobeZoomInScene,
  VideoComposition,
  calculateVideoMetadata,
  getTotalFrames,
} from '@geovideo/templates';
import type { VideoCompositionProps } from '@geovideo/templates';

const globeScene = exampleSpec.scenes.find((s) => s.type === 'globe_zoom_in');
if (!globeScene || globeScene.type !== 'globe_zoom_in') {
  throw new Error('exampleSpec must contain a globe_zoom_in scene');
}
const GLOBE_ONLY_SECONDS = 8;
const GLOBE_ONLY_SPEC: VideoSpec = {
  ...exampleSpec,
  scenes: [{ ...globeScene, durationSec: GLOBE_ONLY_SECONDS }],
};

/** Served from public/ (copied there by scripts/copy-maplibre-worker.mjs). */
const MAP_WORKER_URL = staticFile('maplibre-gl-worker.mjs');

function GlobeZoomOnly({ spec }: { spec: VideoSpec }) {
  const scene = spec.scenes[0];
  if (!scene || scene.type !== 'globe_zoom_in')
    throw new Error('GlobeZoomOnly needs a globe scene');
  return (
    <GlobeZoomInScene
      scene={scene}
      spec={spec}
      durationInFrames={getTotalFrames(spec)}
      mapWorkerUrl={MAP_WORKER_URL}
    />
  );
}

export function RemotionRoot() {
  return (
    <>
      <Composition
        id="RealEstateVideo"
        component={VideoComposition}
        defaultProps={
          { spec: exampleSpec, mapWorkerUrl: MAP_WORKER_URL } satisfies VideoCompositionProps
        }
        calculateMetadata={({ props }) => calculateVideoMetadata(props.spec)}
        durationInFrames={1}
        fps={30}
        width={1920}
        height={1080}
      />
      <Composition
        id="GlobeZoomOnly"
        component={GlobeZoomOnly}
        defaultProps={{ spec: GLOBE_ONLY_SPEC }}
        calculateMetadata={({ props }) => calculateVideoMetadata(props.spec)}
        durationInFrames={1}
        fps={30}
        width={1920}
        height={1080}
      />
    </>
  );
}
