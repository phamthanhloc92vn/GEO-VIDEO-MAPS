import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  PathSafetyError,
  assertFileStem,
  assertSlug,
  resolveInside,
  slugify,
  toRelative,
} from '../src/lib.js';

let dir = '';
let root = '';
let outside = '';
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'gv-path-'));
  root = join(dir, 'ws');
  outside = join(dir, 'secret');
  await mkdir(root, { recursive: true });
  await mkdir(outside, { recursive: true });
  await writeFile(join(outside, 'x.txt'), 'secret');
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('resolveInside', () => {
  it('accepts relative paths inside the root (existing or not)', async () => {
    expect(await resolveInside(root, 'projects/a/spec.json')).toBe(
      join(root, 'projects', 'a', 'spec.json'),
    );
    expect(await resolveInside(root, 'a\\b.json')).toBe(join(root, 'a', 'b.json'));
    expect(await resolveInside(root, '.')).toBe(root);
  });

  it('accepts an absolute path that is inside the root', async () => {
    const p = join(root, 'projects', 'a.json');
    expect(await resolveInside(root, p)).toBe(p);
  });

  it.each(['../secret/x.txt', 'a/../../secret/x.txt', 'projects/..\\..\\secret', '..', 'a/..'])(
    'rejects ".." segments: %s',
    async (p) => {
      await expect(resolveInside(root, p)).rejects.toBeInstanceOf(PathSafetyError);
    },
  );

  it('rejects absolute paths outside the root', async () => {
    await expect(resolveInside(root, join(outside, 'x.txt'))).rejects.toThrow(/ngoài thư mục/);
    await expect(resolveInside(root, '/etc/passwd')).rejects.toBeInstanceOf(PathSafetyError);
  });

  it.each([
    'C:\\Windows\\win.ini',
    'D:/data/x.json',
    'C:foo.txt',
    '\\\\server\\share\\x',
    '//server/share/x',
    '\\\\?\\C:\\x',
  ])('rejects drive letters / UNC / device paths: %s', async (p) => {
    await expect(resolveInside(root, p)).rejects.toBeInstanceOf(PathSafetyError);
  });

  it('rejects empty, NUL and non-string input', async () => {
    await expect(resolveInside(root, '')).rejects.toBeInstanceOf(PathSafetyError);
    await expect(resolveInside(root, 'a\0b')).rejects.toBeInstanceOf(PathSafetyError);
    await expect(resolveInside(root, undefined as never)).rejects.toBeInstanceOf(PathSafetyError);
  });

  it('rejects a link that leaves the root (also for files that do not exist yet)', async () => {
    try {
      await symlink(outside, join(root, 'link'), 'junction');
    } catch {
      return; // links not permitted on this machine: nothing to verify
    }
    await expect(resolveInside(root, 'link/x.txt')).rejects.toThrow(/liên kết|symlink/);
    await expect(resolveInside(root, 'link/new/file.json')).rejects.toBeInstanceOf(PathSafetyError);
  });

  it('toRelative uses forward slashes', () => {
    expect(toRelative(root, join(root, 'projects', 'a', 'spec.json'))).toBe('projects/a/spec.json');
  });
});

describe('ids and names', () => {
  it('slugify removes Vietnamese diacritics', () => {
    expect(slugify('Sakura Riverside - Thủ Đức!')).toBe('sakura-riverside-thu-duc');
    expect(slugify('!!!')).toBe('video');
  });
  it('assertSlug only allows lowercase slugs', () => {
    expect(() => assertSlug('sakura-riverside')).not.toThrow();
    for (const bad of ['', '..', 'a/b', 'A', 'a b', '-a', 'a-', 'a--b', 'C:\\x']) {
      expect(() => assertSlug(bad), bad).toThrow(PathSafetyError);
    }
  });
  it('assertFileStem rejects directories and tricks', () => {
    expect(() => assertFileStem('sakura-final_v2.1')).not.toThrow();
    for (const bad of ['a/b', 'a\\b', '..', 'a..b', '.hidden', '', 'x'.repeat(100), 'a.mp4/../b']) {
      expect(() => assertFileStem(bad), bad).toThrow(PathSafetyError);
    }
  });
});
