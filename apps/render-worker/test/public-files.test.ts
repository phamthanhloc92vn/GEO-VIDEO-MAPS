import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { copyPublicFilesIntoBundle } from '../src/bundle.js';

let dir = '';
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = '';
});

describe('copyPublicFilesIntoBundle', () => {
  it('copies into <bundle>/public/<publicPath>, keeping same-size files', async () => {
    dir = await mkdtemp(join(tmpdir(), 'gv-bundle-'));
    const bundle = join(dir, 'bundle');
    await mkdir(bundle, { recursive: true });
    const src = join(dir, 'a.txt');
    await writeFile(src, 'hello');
    const files = [{ file: src, publicPath: 'ws/ab12/a.txt' }];
    expect(await copyPublicFilesIntoBundle(bundle, files)).toBe(1);
    expect(await readFile(join(bundle, 'public', 'ws', 'ab12', 'a.txt'), 'utf8')).toBe('hello');
    expect(await copyPublicFilesIntoBundle(bundle, files)).toBe(0);
  });
  it('does nothing for http(s) serve URLs or no files', async () => {
    expect(
      await copyPublicFilesIntoBundle('https://x.test', [{ file: 'a', publicPath: 'b' }]),
    ).toBe(0);
    expect(await copyPublicFilesIntoBundle('/nowhere', [])).toBe(0);
  });
});
