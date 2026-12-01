import { fade } from '@remotion/transitions/fade';
import { slide } from '@remotion/transitions/slide';
import type {
  TransitionPresentation,
  TransitionPresentationComponentProps,
} from '@remotion/transitions';
import type { Transition } from '@geovideo/scene-spec';
import { AbsoluteFill, interpolate } from 'remotion';

export type TransitionKind = 'fade' | 'slide' | 'zoom';

/** Maps a spec transition to the presentation kind we render (null: hard cut / no transition). */
export function getTransitionKind(transition: Transition | undefined): TransitionKind | null {
  if (!transition || transition.type === 'none') return null;
  return transition.type;
}

type ZoomProps = Record<string, unknown>;

const ZoomPresentationComponent = ({
  children,
  presentationDirection,
  presentationProgress,
}: TransitionPresentationComponentProps<ZoomProps>) => {
  const entering = presentationDirection === 'entering';
  const scale = entering
    ? interpolate(presentationProgress, [0, 1], [1.15, 1])
    : interpolate(presentationProgress, [0, 1], [1, 0.9]);
  const opacity = entering ? presentationProgress : 1 - presentationProgress;
  return <AbsoluteFill style={{ opacity, transform: `scale(${scale})` }}>{children}</AbsoluteFill>;
};

/** Small custom presentation: incoming scene scales down into place while fading in. */
export function zoomPresentation(): TransitionPresentation<ZoomProps> {
  return { component: ZoomPresentationComponent, props: {} };
}

/** Builds the Remotion presentation for a transition kind. */
export function createPresentation(
  kind: TransitionKind,
): TransitionPresentation<Record<string, unknown>> {
  switch (kind) {
    case 'fade':
      return fade() as TransitionPresentation<Record<string, unknown>>;
    case 'slide':
      return slide({ direction: 'from-right' }) as TransitionPresentation<Record<string, unknown>>;
    case 'zoom':
      return zoomPresentation();
  }
}
