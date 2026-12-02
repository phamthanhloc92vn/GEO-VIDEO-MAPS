import { describe, expect, it } from 'vitest';
import { PatchError, applyPatch } from '../src/lib.js';

const doc = { a: 1, list: [{ x: 1 }, { x: 2 }], nested: { k: 'v' } };

describe('applyPatch', () => {
  it('replaces, adds and removes without touching the input', () => {
    const out = applyPatch(doc, [
      { op: 'replace', path: '/a', value: 2 },
      { op: 'replace', path: '/list/1/x', value: 9 },
      { op: 'add', path: '/list/-', value: { x: 3 } },
      { op: 'add', path: '/list/0', value: { x: 0 } },
      { op: 'add', path: '/nested/new', value: true },
      { op: 'remove', path: '/nested/k' },
    ]);
    expect(out).toEqual({
      a: 2,
      list: [{ x: 0 }, { x: 1 }, { x: 9 }, { x: 3 }],
      nested: { new: true },
    });
    expect(doc.a).toBe(1);
    expect(doc.list).toHaveLength(2);
  });
  it('unescapes ~0 and ~1', () => {
    expect(
      applyPatch({ 'a/b': { '~': 1 } }, [{ op: 'replace', path: '/a~1b/~0', value: 2 }]),
    ).toEqual({ 'a/b': { '~': 2 } });
  });
  it('reports bad paths with PatchError', () => {
    const bad = (op: Parameters<typeof applyPatch>[1]) => () => applyPatch(doc, op);
    expect(bad([{ op: 'replace', path: 'a', value: 1 }])).toThrow(PatchError);
    expect(bad([{ op: 'replace', path: '/zzz', value: 1 }])).toThrow(/Không có khoá/);
    expect(bad([{ op: 'replace', path: '/list/5/x', value: 1 }])).toThrow(PatchError);
    expect(bad([{ op: 'replace', path: '/list/2', value: 1 }])).toThrow(PatchError);
    expect(bad([{ op: 'remove', path: '/nope/deeper' }])).toThrow(PatchError);
    expect(bad([{ op: 'add', path: '/a' }])).toThrow(/value/);
    expect(bad([{ op: 'remove', path: '' }])).toThrow(PatchError);
  });
});
