import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startRenderPump, waitForIdle } from '../src/map/useFrameMap.js';

type Handler = () => void;

/** Minimal stand-in for the MapLibre methods the pump uses. */
function fakeMap() {
  type PumpMap = Parameters<typeof waitForIdle>[0];
  const handlers = new Map<string, Handler[]>();
  const map = {
    redraw: vi.fn(),
    triggerRepaint: vi.fn(),
    once(event: string, h: Handler) {
      handlers.set(event, [...(handlers.get(event) ?? []), h]);
    },
    emit(event: string) {
      const hs = handlers.get(event) ?? [];
      handlers.delete(event);
      hs.forEach((h) => h());
    },
  };
  return map as typeof map & PumpMap;
}

describe('render pump (preview with paused requestAnimationFrame)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('redraws on a timer until stopped', () => {
    const map = fakeMap();
    const stop = startRenderPump(map, 50);
    vi.advanceTimersByTime(160);
    expect(map.redraw).toHaveBeenCalledTimes(3);
    stop();
    vi.advanceTimersByTime(500);
    expect(map.redraw).toHaveBeenCalledTimes(3);
  });

  it('survives a map that throws on redraw', () => {
    const map = fakeMap();
    map.redraw.mockImplementation(() => {
      throw new Error('removed');
    });
    startRenderPump(map, 10);
    expect(() => vi.advanceTimersByTime(50)).not.toThrow();
  });

  it('waitForIdle with a pump resolves on idle and stops pumping', async () => {
    const map = fakeMap();
    const p = waitForIdle(map, 50);
    vi.advanceTimersByTime(100);
    expect(map.redraw).toHaveBeenCalledTimes(2);
    map.emit('idle');
    await p;
    vi.advanceTimersByTime(500);
    expect(map.redraw).toHaveBeenCalledTimes(2);
    expect(map.triggerRepaint).toHaveBeenCalledTimes(1);
  });

  it('waitForIdle without pumpMs (renderer path) never force-redraws', async () => {
    const map = fakeMap();
    const p = waitForIdle(map);
    vi.advanceTimersByTime(1000);
    map.emit('idle');
    await p;
    expect(map.redraw).not.toHaveBeenCalled();
  });

  it('stops pumping when the map is removed before idle', () => {
    const map = fakeMap();
    void waitForIdle(map, 50);
    vi.advanceTimersByTime(60);
    map.emit('remove');
    vi.advanceTimersByTime(500);
    expect(map.redraw).toHaveBeenCalledTimes(1);
  });
});
