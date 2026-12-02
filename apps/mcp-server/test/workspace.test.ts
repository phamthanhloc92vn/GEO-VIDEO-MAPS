import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Workspace } from '../src/workspace.js';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe('Workspace.writeJson', () => {
  it('survives many concurrent writes of the same file; the last write wins, no temp files left', async () => {
    const root = await mkdtemp(join(tmpdir(), 'geovideo-ws-'));
    dirs.push(root);
    const ws = new Workspace(root);
    const file = join(root, 'jobs', 'job.json');
    await Promise.all(Array.from({ length: 40 }, (_, i) => ws.writeJson(file, { n: i })));
    expect(await ws.readJson<{ n: number }>(file)).toEqual({ n: 39 });
    expect(await readdir(join(root, 'jobs'))).toEqual(['job.json']);
  });
});
