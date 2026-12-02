/**
 * Minimal JSON Patch (RFC 6902 subset: add, replace, remove) for editing a spec without resending
 * it. Paths are JSON Pointers: "/scenes/2/durationSec", "/scenes/-" (append), "/assets/0/url".
 */
export interface PatchOp {
  op: 'add' | 'replace' | 'remove';
  path: string;
  value?: unknown;
}

export class PatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PatchError';
  }
}

function parsePointer(path: string): string[] {
  if (path === '') return [];
  if (!path.startsWith('/'))
    throw new PatchError(
      `Đường dẫn patch "${path}" phải bắt đầu bằng "/" (ví dụ "/scenes/2/durationSec").`,
    );
  return path
    .slice(1)
    .split('/')
    .map((seg) => seg.replace(/~1/g, '/').replace(/~0/g, '~'));
}

type Container = Record<string, unknown> | unknown[];

function isContainer(v: unknown): v is Container {
  return typeof v === 'object' && v !== null;
}

function index(seg: string, length: number, allowEnd: boolean, path: string): number {
  if (seg === '-' && allowEnd) return length;
  if (!/^(0|[1-9]\d*)$/.test(seg))
    throw new PatchError(`"${seg}" không phải chỉ số mảng hợp lệ (patch "${path}").`);
  const i = Number(seg);
  if (i > length || (!allowEnd && i === length)) {
    throw new PatchError(`Chỉ số ${i} vượt quá mảng có ${length} phần tử (patch "${path}").`);
  }
  return i;
}

/** Applies the operations in order to a deep copy; throws PatchError on a bad path. */
export function applyPatch(doc: unknown, ops: readonly PatchOp[]): unknown {
  let root: unknown = structuredClone(doc);
  for (const op of ops) {
    const segs = parsePointer(op.path);
    if (segs.length === 0) {
      if (op.op === 'remove') throw new PatchError('Không thể xoá toàn bộ spec.');
      root = structuredClone(op.value);
      continue;
    }
    let parent: unknown = root;
    for (const seg of segs.slice(0, -1)) {
      if (!isContainer(parent)) throw new PatchError(`Không có "${seg}" trong "${op.path}".`);
      const next: unknown = Array.isArray(parent)
        ? parent[index(seg, parent.length, false, op.path)]
        : parent[seg];
      if (next === undefined) throw new PatchError(`Không có "${seg}" trong "${op.path}".`);
      parent = next;
    }
    if (!isContainer(parent))
      throw new PatchError(`"${op.path}": phần tử cha không phải object/mảng.`);
    const last = segs[segs.length - 1] as string;
    const value = op.op === 'remove' ? undefined : structuredClone(op.value);
    if (op.op !== 'remove' && op.value === undefined) {
      throw new PatchError(`Patch "${op.op} ${op.path}" thiếu \`value\`.`);
    }
    if (Array.isArray(parent)) {
      if (op.op === 'add') parent.splice(index(last, parent.length, true, op.path), 0, value);
      else if (op.op === 'replace') parent[index(last, parent.length, false, op.path)] = value;
      else parent.splice(index(last, parent.length, false, op.path), 1);
    } else if (op.op === 'add') {
      parent[last] = value;
    } else {
      if (!(last in parent))
        throw new PatchError(
          `Không có khoá "${last}" để ${op.op === 'replace' ? 'thay' : 'xoá'} ("${op.path}"). Dùng "add" để thêm khoá mới.`,
        );
      if (op.op === 'replace') parent[last] = value;
      else delete parent[last];
    }
  }
  return root;
}
