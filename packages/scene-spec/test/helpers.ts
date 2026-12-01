import raw from '../src/examples/can-ho-mau.json' with { type: 'json' };
import { parseVideoSpec } from '../src/index.js';

/** Fresh mutable deep copy of the example spec JSON. */
export function cloneExample(): any {
  return structuredClone(raw);
}

export function errorsFor(input: unknown) {
  const res = parseVideoSpec(input);
  if (res.success) throw new Error('expected parse failure');
  return res.errors;
}

/** Minimal valid spec with the given scenes (no transitions unless provided). */
export function minimalSpec(
  scenes: unknown[] = [{ id: 's1', type: 'globe_zoom_in', durationSec: 5, target: [106.7, 10.8] }],
) {
  return {
    version: '1',
    meta: { title: 'T', aspectRatio: '16:9' },
    project: { name: 'P', location: [106.7, 10.8] },
    brand: { primaryColor: '#000', secondaryColor: '#fff' },
    scenes,
  };
}
