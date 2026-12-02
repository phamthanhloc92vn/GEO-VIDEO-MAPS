import { Fragment } from 'react';
import type { ComponentType } from 'react';
import { TransitionSeries, linearTiming } from '@remotion/transitions';
import { AbsoluteFill, Html5Audio, Sequence, useCurrentFrame, useVideoConfig } from 'remotion';
import type { Scene, VideoSpec } from '@geovideo/scene-spec';
import { LogoBadge } from './AssetImage.js';
import {
  getAudioPlan,
  getDuckEnvelope,
  getMusicVolume,
  getNarrationClips,
  getSpeechWindows,
} from './audio.js';
import { getUnit } from './layout.js';
import { getSceneFrames, getTotalFrames } from './metadata.js';
import { sceneComponents } from './scenes/registry.js';
import type { SceneProps } from './scenes/types.js';
import { CreditLine, SubtitleOverlay } from './Subtitles.js';
import { createPresentation, getTransitionKind } from './transitions.js';
import { getWatermarkOpacity } from './watermark.js';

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
 * Background music (looped, 1 s fade in / 2 s fade out) + audio:
 *  - one global voiceover track (`audio.voiceoverAssetId`) ducks the music to 40 % for the whole
 *    video (legacy behaviour);
 *  - per-scene narration clips (`scene.narrationAudio`) play at scene start + offset and duck the
 *    music to 40 % only while speech plays, with 0.25 s ramps (getDuckEnvelope).
 */
function SpecAudio({ spec }: { spec: VideoSpec }) {
  const plan = getAudioPlan(spec);
  const { fps } = useVideoConfig();
  const total = getTotalFrames(spec);
  const clips = getNarrationClips(spec);
  const windows = getSpeechWindows(spec);
  return (
    <>
      {plan.musicSrc ? (
        <Html5Audio
          src={plan.musicSrc}
          loop
          loopVolumeCurveBehavior="extend"
          volume={(f) =>
            getMusicVolume(
              f,
              total,
              fps,
              plan.musicVolume,
              plan.ducked,
              getDuckEnvelope(f, windows, fps),
            )
          }
        />
      ) : null}
      {plan.voiceoverSrc ? <Html5Audio src={plan.voiceoverSrc} volume={1} /> : null}
      {clips.map((clip) => (
        <Sequence
          key={clip.sceneId}
          from={clip.startFrame}
          durationInFrames={clip.durationInFrames}
          layout="none"
          name={`Lời đọc: ${clip.sceneId}`}
        >
          <Html5Audio src={clip.src} volume={1} />
        </Sequence>
      ))}
    </>
  );
}

/** Small brand logo, top right, fading in after the globe intro and out before the CTA scene. */
function LogoWatermark({ spec }: { spec: VideoSpec }) {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const unit = getUnit(width, height);
  const opacity = getWatermarkOpacity(spec, frame);
  if (opacity <= 0) return null;
  return (
    <LogoBadge
      spec={spec}
      unit={unit}
      height={46 * unit}
      opacity={opacity}
      style={{ position: 'absolute', top: 36 * unit, right: 40 * unit }}
    />
  );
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
      <LogoWatermark spec={spec} />
      <SubtitleOverlay spec={spec} />
      <CreditLine spec={spec} />
      <SpecAudio spec={spec} />
    </AbsoluteFill>
  );
}
