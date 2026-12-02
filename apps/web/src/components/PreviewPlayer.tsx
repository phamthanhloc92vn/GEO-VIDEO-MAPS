import { useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import type { Ref } from 'react';
import { Player } from '@remotion/player';
import type { PlayerRef } from '@remotion/player';
import type { VideoSpec } from '@geovideo/scene-spec';
import { VideoComposition, calculateVideoMetadata } from '@geovideo/templates';
import { MAP_WORKER_URL } from './mapWorker.js';

export interface PreviewHandle {
  seekToFrame(frame: number): void;
  pause(): void;
}

/** The live preview: the same `VideoComposition` the renderer uses, played in the browser. */
export default function PreviewPlayer({
  spec,
  onFrame,
  handleRef,
}: {
  spec: VideoSpec;
  onFrame?: (frame: number) => void;
  handleRef?: Ref<PreviewHandle>;
}) {
  const player = useRef<PlayerRef>(null);
  const meta = useMemo(() => calculateVideoMetadata(spec), [spec]);
  const inputProps = useMemo(() => ({ spec, mapWorkerUrl: MAP_WORKER_URL }), [spec]);

  useImperativeHandle(
    handleRef,
    () => ({
      seekToFrame: (frame: number) => {
        const p = player.current;
        if (!p) return;
        p.pause();
        p.seekTo(Math.max(0, Math.min(meta.durationInFrames - 1, Math.round(frame))));
      },
      pause: () => player.current?.pause(),
    }),
    [meta.durationInFrames],
  );

  useEffect(() => {
    const p = player.current;
    if (!p || !onFrame) return;
    const handler = (e: { detail: { frame: number } }) => onFrame(e.detail.frame);
    p.addEventListener('frameupdate', handler);
    return () => p.removeEventListener('frameupdate', handler);
  }, [onFrame]);

  return (
    <Player
      ref={player}
      component={VideoComposition}
      inputProps={inputProps}
      durationInFrames={meta.durationInFrames}
      fps={meta.fps}
      compositionWidth={meta.width}
      compositionHeight={meta.height}
      controls
      clickToPlay
      spaceKeyToPlayOrPause={false}
      style={{ width: '100%' }}
      errorFallback={({ error }) => (
        <div style={{ color: '#fff', padding: 16, fontSize: 14 }}>
          Không dựng được xem trước: {error.message}
        </div>
      )}
    />
  );
}
