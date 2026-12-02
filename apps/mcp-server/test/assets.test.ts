import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { exampleSpec } from '@geovideo/scene-spec';
import type { VideoSpec } from '@geovideo/scene-spec';
import { Workspace, applyQuality, prepareSpecAssets, resolveFrame } from '../src/lib.js';

let dir = '';
let ws: Workspace;
let studio = '';
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'gv-assets-'));
  ws = new Workspace(join(dir, 'ws'));
  await ws.init();
  studio = join(dir, 'studio-public');
  await mkdir(join(studio, 'sample'), { recursive: true });
  await writeFile(join(studio, 'sample', 'a.svg'), '<svg/>');
  await mkdir(join(ws.root, 'projects', 'p', 'assets'), { recursive: true });
  await writeFile(join(ws.root, 'projects', 'p', 'assets', 'phòng khách 1.jpg'), 'jpg');
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** Only `assets` matters to the asset policy (scenes keep the example's, which is fine here). */
function specWith(urls: string[]): VideoSpec {
  return {
    ...(exampleSpec as VideoSpec),
    assets: urls.map((url, i) => ({ id: `a${i}`, kind: 'image' as const, url })),
  };
}

const prepare = (urls: string[]) =>
  prepareSpecAssets(specWith(urls), { workspace: ws, studioPublicDir: studio });

describe('prepareSpecAssets', () => {
  it('keeps http(s) and data URLs untouched', async () => {
    const r = await prepare([
      'https://example.com/a.jpg',
      'http://example.com/b.png',
      'data:image/png;base64,AAAA',
    ]);
    expect(r.issues).toEqual([]);
    expect(r.spec.assets.map((a) => a.url)).toEqual([
      'https://example.com/a.jpg',
      'http://example.com/b.png',
      'data:image/png;base64,AAAA',
    ]);
    expect(r.publicFiles).toEqual([]);
  });

  it('copies workspace files into the bundle under ws/<hash>/<safe name>', async () => {
    const r = await prepare(['projects/p/assets/phòng khách 1.jpg']);
    expect(r.issues).toEqual([]);
    expect(r.spec.assets[0]!.url).toMatch(/^ws\/[0-9a-f]{12}\/ph_ng_kh_ch_1\.jpg$/);
    expect(r.publicFiles).toHaveLength(1);
    expect(r.publicFiles[0]!.file).toBe(
      join(ws.root, 'projects', 'p', 'assets', 'phòng khách 1.jpg'),
    );
    expect(r.publicFiles[0]!.publicPath).toBe(r.spec.assets[0]!.url);
  });

  it('accepts an absolute path that is inside the workspace', async () => {
    const abs = join(ws.root, 'projects', 'p', 'assets', 'phòng khách 1.jpg');
    const r = await prepare([abs]);
    expect(r.issues).toEqual([]);
    expect(r.spec.assets[0]!.url).toMatch(/^ws\//);
  });

  it('keeps studio public files as their relative path (staticFile) and copies them too', async () => {
    const r = await prepare(['sample/a.svg']);
    expect(r.issues).toEqual([]);
    expect(r.spec.assets[0]!.url).toBe('sample/a.svg');
    expect(r.publicFiles).toEqual([
      { file: join(studio, 'sample', 'a.svg'), publicPath: 'sample/a.svg' },
    ]);
    const abs = await prepare([join(studio, 'sample', 'a.svg')]);
    expect(abs.issues).toEqual([]);
    expect(abs.spec.assets[0]!.url).toBe('sample/a.svg');
  });

  it('rejects file: URLs, other schemes, "..", outside absolute paths, drive letters and UNC', async () => {
    const bad = [
      'file:///C:/Users/x/a.jpg',
      'FILE://host/share/a.jpg',
      'ftp://example.com/a.jpg',
      'javascript:alert(1)',
      '../secret.jpg',
      'projects/../../secret.jpg',
      join(dir, 'secret.jpg'),
      'C:\\Windows\\win.ini',
      'D:/x/a.jpg',
      '\\\\server\\share\\a.jpg',
      'projects/p/assets/missing.jpg',
    ];
    const r = await prepare(bad);
    expect(r.issues).toHaveLength(bad.length);
    expect(r.publicFiles).toEqual([]);
    expect(r.spec.assets.map((a) => a.url)).toEqual(bad); // nothing was rewritten
    expect(r.issues[0]).toMatch(/file:/);
    expect(r.issues.at(-1)).toMatch(/không tìm thấy file/);
  });

  it('rejects a symlinked folder that leads out of the workspace', async () => {
    const secret = join(dir, 'secret');
    await mkdir(secret, { recursive: true });
    await writeFile(join(secret, 'x.jpg'), 'secret');
    try {
      await symlink(secret, join(ws.root, 'projects', 'p', 'assets', 'link'), 'junction');
    } catch {
      return;
    }
    const r = await prepare(['projects/p/assets/link/x.jpg']);
    expect(r.issues).toHaveLength(1);
    expect(r.publicFiles).toEqual([]);
  });
});

describe('quality and frame helpers', () => {
  it('applyQuality only changes the resolution for preview720', () => {
    const spec = exampleSpec as VideoSpec;
    expect(applyQuality(spec, 'full')).toBe(spec);
    const p = applyQuality(spec, 'preview720');
    expect(p.meta.resolution).toBe('720p');
    expect(spec.meta.resolution).not.toBe('720p');
  });

  it('resolveFrame maps scene fractions and times to frames inside the video', () => {
    const spec = exampleSpec as VideoSpec;
    expect(resolveFrame(spec, { atSec: 0 })).toEqual({ frame: 0, timeSec: 0 });
    expect(resolveFrame(spec, { atSec: 2 }).frame).toBe(2 * spec.meta.fps);
    expect(resolveFrame(spec, { atSec: -5 }).frame).toBe(0);
    const mid = resolveFrame(spec, { sceneId: 'location' });
    const start = resolveFrame(spec, { sceneId: 'location', fraction: 0 });
    const end = resolveFrame(spec, { sceneId: 'location', fraction: 1 });
    expect(start.frame).toBeLessThan(mid.frame);
    expect(mid.frame).toBeLessThan(end.frame);
    expect(() => resolveFrame(spec, { sceneId: 'nope' })).toThrow(/Các scene/);
    expect(() => resolveFrame(spec, {})).toThrow(/atSec/);
  });
});
