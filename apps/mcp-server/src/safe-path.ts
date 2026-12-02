import { lstat, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

/** Thrown when a path / id / file name breaks the workspace safety rules. */
export class PathSafetyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PathSafetyError';
  }
}

const MAX_PATH_LENGTH = 1024;

function isInside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** Lexical checks shared by every path coming from the model. */
function assertPlainPath(input: unknown, what: string): asserts input is string {
  if (typeof input !== 'string' || input.trim() === '') {
    throw new PathSafetyError(`${what}: cần một đường dẫn (chuỗi, không rỗng).`);
  }
  if (input.length > MAX_PATH_LENGTH) throw new PathSafetyError(`${what}: đường dẫn quá dài.`);
  if (input.includes('\0')) throw new PathSafetyError(`${what}: đường dẫn chứa ký tự NUL.`);
  // UNC / device paths (double-backslash server paths, device paths) and drive-relative paths (C:foo) are never ok.
  if (/^[\\/]{2}/.test(input)) {
    throw new PathSafetyError(`${what}: không dùng đường dẫn UNC / thiết bị ("${input}").`);
  }
  if (/^[a-zA-Z]:(?![\\/])/.test(input)) {
    throw new PathSafetyError(`${what}: đường dẫn theo ổ đĩa không rõ ràng ("${input}").`);
  }
  if (input.split(/[\\/]+/).includes('..')) {
    throw new PathSafetyError(`${what}: không được dùng ".." ("${input}").`);
  }
}

/** Deepest existing ancestor of `path` (or `path` itself), resolved through symlinks. */
async function realExistingAncestor(path: string): Promise<{ real: string; rest: string[] }> {
  const rest: string[] = [];
  let current = path;
  for (;;) {
    try {
      await lstat(current);
      return { real: await realpath(current), rest };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error;
      const parent = dirname(current);
      if (parent === current) return { real: current, rest };
      rest.unshift(current.slice(parent.length).replace(/^[\\/]+/, ''));
      current = parent;
    }
  }
}

/**
 * Resolves `input` (relative to `root`, or absolute) and guarantees the result is inside `root`:
 * no `..` segment, no UNC / drive-relative path, not an absolute path elsewhere, and no symlink
 * (or junction) that leads out of `root`. The target does not have to exist.
 */
export async function resolveInside(
  root: string,
  input: string,
  what = 'Đường dẫn',
): Promise<string> {
  assertPlainPath(input, what);
  const absRoot = resolve(root);
  const target = resolve(absRoot, input);
  if (!isInside(absRoot, target)) {
    throw new PathSafetyError(
      `${what} "${input}" nằm ngoài thư mục cho phép (${absRoot}). Chỉ dùng đường dẫn bên trong thư mục này.`,
    );
  }
  const realRoot = await realpath(absRoot).catch(() => absRoot);
  const { real, rest } = await realExistingAncestor(target);
  const realTarget = rest.length ? join(real, ...rest) : real;
  if (!isInside(realRoot, realTarget)) {
    throw new PathSafetyError(
      `${what} "${input}" trỏ ra ngoài thư mục cho phép qua liên kết (symlink/junction).`,
    );
  }
  return target;
}

/** Path of `abs` relative to `root` with forward slashes (what the model sees and passes back). */
export function toRelative(root: string, abs: string): string {
  return relative(resolve(root), resolve(abs)).split(sep).join('/');
}

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

/** Project ids are lowercase slugs: a-z, 0-9 and single hyphens. */
export function assertSlug(id: unknown, what = 'projectId'): asserts id is string {
  if (typeof id !== 'string' || !SLUG_RE.test(id) || id.includes('--')) {
    throw new PathSafetyError(
      `${what} "${String(id)}" không hợp lệ: chỉ dùng chữ thường a-z, số 0-9 và dấu gạch ngang (ví dụ "sakura-riverside").`,
    );
  }
}

/** "Sakura Riverside Thủ Đức" -> "sakura-riverside-thu-duc" (diacritics removed, max 48 chars). */
export function slugify(text: string): string {
  const slug = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return slug || 'video';
}

const STEM_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

/** A file name without directories or extension tricks, e.g. "sakura-final". */
export function assertFileStem(name: unknown, what = 'outputName'): asserts name is string {
  if (typeof name !== 'string' || !STEM_RE.test(name) || name.includes('..')) {
    throw new PathSafetyError(
      `${what} "${String(name)}" không hợp lệ: chỉ chữ, số, ".", "_", "-" (tối đa 80 ký tự), không có thư mục hay "..".`,
    );
  }
}
