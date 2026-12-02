import { useCurrentFrame, useVideoConfig } from 'remotion';
import { getOrientation, getUnit } from './layout.js';
import type { Orientation } from './layout.js';

export interface SceneLayout {
  frame: number;
  width: number;
  height: number;
  fps: number;
  unit: number;
  orientation: Orientation;
}

/** Frame (local to the scene's Sequence), canvas size, design unit and orientation. */
export function useSceneLayout(): SceneLayout {
  const frame = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  return {
    frame,
    width,
    height,
    fps,
    unit: getUnit(width, height),
    orientation: getOrientation(width, height),
  };
}
