import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Repo } from '../src/repo.js';
import { createTestEnv } from './helpers.js';
import type { TestEnv } from './helpers.js';

let t: TestEnv;
let repo: Repo;
let clock = 1_000_000;
beforeAll(async () => {
  t = await createTestEnv();
  repo = new Repo(t.env.DB, () => clock);
});
afterAll(() => t.dispose());

const spec = { hello: 'world' };

describe('projects', () => {
  it('creates, reads, lists and updates', async () => {
    await repo.createProject({ id: 'p1', name: 'Dự án 1', spec, brief: null });
    clock += 10;
    await repo.createProject({ id: 'p2', name: 'Dự án 2', spec, brief: { a: 1 } });
    const p1 = await repo.getProject('p1');
    expect(p1).toMatchObject({
      id: 'p1',
      name: 'Dự án 1',
      spec,
      brief: null,
      createdAt: 1_000_000,
    });
    expect((await repo.getProject('p2'))?.brief).toEqual({ a: 1 });
    expect(await repo.getProject('nope')).toBeNull();
    expect((await repo.listProjects(10, 0)).map((p) => p.id)).toEqual(['p2', 'p1']);
    expect((await repo.listProjects(1, 1)).map((p) => p.id)).toEqual(['p1']);

    clock += 10;
    const updated = await repo.updateProject('p1', {
      name: 'Đổi tên',
      spec: { v: 2 },
      brief: null,
    });
    expect(updated).toMatchObject({ name: 'Đổi tên', spec: { v: 2 }, updatedAt: clock });
    expect(await repo.updateProject('missing', { name: 'x' })).toBeNull();
    expect(await repo.projectExists('p1')).toBe(true);
    expect(await repo.projectExists('zz')).toBe(false);
  });

  it('rejects a duplicate id', async () => {
    await repo.createProject({ id: 'dup', name: 'a', spec, brief: null });
    await expect(repo.createProject({ id: 'dup', name: 'b', spec, brief: null })).rejects.toThrow();
  });
});

describe('assets', () => {
  it('stores assets per project and looks them up by id', async () => {
    await repo.createProject({ id: 'pa', name: 'a', spec, brief: null });
    await repo.createProject({ id: 'pb', name: 'b', spec, brief: null });
    const base = {
      source: 'upload' as const,
      contentType: 'image/png',
      sizeBytes: 5,
      name: 'a.png',
    };
    await repo.createAsset({ ...base, id: 'ast_1', projectId: 'pa', kind: 'image', r2Key: 'k/1' });
    await repo.createAsset({ ...base, id: 'ast_2', projectId: 'pa', kind: 'logo', r2Key: 'k/2' });
    await repo.createAsset({ ...base, id: 'ast_3', projectId: 'pb', kind: 'image', r2Key: 'k/3' });
    await repo.createAsset({
      ...base,
      id: 'gen_1',
      projectId: 'pa',
      kind: 'audio',
      source: 'generated',
      r2Key: 'k/4',
    });

    expect((await repo.listAssets('pa')).map((a) => a.id)).toEqual(['ast_1', 'ast_2']); // no generated
    const got = await repo.getAssetsByIds('pa', ['ast_1', 'ast_3', 'gen_1', 'nope']);
    expect([...got.keys()].sort()).toEqual(['ast_1', 'gen_1']); // ast_3 belongs to another project
    expect((await repo.getAsset('ast_2'))?.kind).toBe('logo');
    expect((await repo.getAssetsByIds('pa', [])).size).toBe(0);
  });

  it('handles more ids than D1 allows bound parameters', async () => {
    const ids = Array.from({ length: 250 }, (_, i) => `ast_many_${i}`);
    const got = await repo.getAssetsByIds('pa', ids);
    expect(got.size).toBe(0);
  });

  it('rejects an unknown kind and deletes assets with the project (cascade)', async () => {
    await expect(
      repo.createAsset({
        id: 'x',
        projectId: 'pa',
        kind: 'pdf' as never,
        source: 'upload',
        name: null,
        r2Key: 'k/x',
        contentType: 'image/png',
        sizeBytes: 1,
      }),
    ).rejects.toThrow();
    await repo.createProject({ id: 'casc', name: 'c', spec, brief: null });
    await repo.createAsset({
      id: 'ast_c',
      projectId: 'casc',
      kind: 'image',
      source: 'upload',
      name: null,
      r2Key: 'k/c',
      contentType: 'image/png',
      sizeBytes: 1,
    });
    await t.env.DB.prepare('DELETE FROM projects WHERE id = ?').bind('casc').run();
    expect(await repo.getAsset('ast_c')).toBeNull();
  });
});

describe('renders', () => {
  const base = {
    projectId: 'p1',
    backend: 'local',
    quality: 'preview720' as const,
    voiceover: true,
    voiceProvider: null,
    voice: null,
    voiceSpeed: null,
    spec,
    deadlineAt: 9_999_999,
  };

  it('creates a queued render and maps every column', async () => {
    await repo.createRender({
      ...base,
      id: 'rnd_1',
      voiceProvider: 'fptai',
      voice: 'banmai',
      voiceSpeed: -1,
    });
    const r = await repo.getRender('rnd_1');
    expect(r).toMatchObject({
      id: 'rnd_1',
      state: 'queued',
      progress: 0,
      tick: 0,
      voiceover: true,
      voiceProvider: 'fptai',
      voice: 'banmai',
      voiceSpeed: -1,
      cancelRequested: false,
      backendHandle: null,
      voicedSpec: null,
      deadlineAt: 9_999_999,
    });
    expect(await repo.getRender('nope')).toBeNull();
  });

  it('claimTick is a compare-and-swap: only one claimant wins', async () => {
    await repo.createRender({ ...base, id: 'rnd_cas' });
    const results = await Promise.all([repo.claimTick('rnd_cas', 0), repo.claimTick('rnd_cas', 0)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect((await repo.getRender('rnd_cas'))?.tick).toBe(1);
    expect(await repo.claimTick('rnd_cas', 0)).toBe(false); // stale
  });

  it('never changes a finished render', async () => {
    await repo.createRender({ ...base, id: 'rnd_done' });
    await repo.markDone('rnd_done', { durationSec: 5 });
    await repo.markFailed('rnd_done', 'x', 'should not apply');
    await repo.updateProgress('rnd_done', { progress: 0.5, state: 'rendering' });
    const r = await repo.getRender('rnd_done');
    expect(r).toMatchObject({ state: 'done', progress: 1, error: null, info: { durationSec: 5 } });
    expect(await repo.claimTick('rnd_done', 0)).toBe(false);
    expect(await repo.forceTick('rnd_done')).toBeNull();
  });

  it('stores the voice-over, the backend handle and failures', async () => {
    await repo.createRender({ ...base, id: 'rnd_flow' });
    await repo.saveVoiceover('rnd_flow', {
      voicedSpec: { v: 1 },
      srtKey: 'renders/rnd_flow/subtitles.srt',
      info: { credits: ['c'] },
    });
    await repo.saveBackendHandle(
      'rnd_flow',
      { kind: 'lambda', renderId: 'abc' },
      {
        lambdaRenderId: 'abc',
        lambdaBucket: 'bkt',
        mp4Key: 'renders/rnd_flow/video.mp4',
      },
    );
    let r = await repo.getRender('rnd_flow');
    expect(r).toMatchObject({
      state: 'rendering',
      voicedSpec: { v: 1 },
      srtKey: 'renders/rnd_flow/subtitles.srt',
      backendHandle: { kind: 'lambda', renderId: 'abc' },
      lambdaRenderId: 'abc',
      lambdaBucket: 'bkt',
      mp4Key: 'renders/rnd_flow/video.mp4',
      info: { credits: ['c'] },
    });
    expect(r?.startedAt).not.toBeNull();
    expect(r?.progress).toBeGreaterThanOrEqual(0.12);
    await repo.markFailed('rnd_flow', 'lambda_error', 'x'.repeat(5000));
    r = await repo.getRender('rnd_flow');
    expect(r?.state).toBe('failed');
    expect(r?.errorCode).toBe('lambda_error');
    expect(r?.error).toHaveLength(2000);
  });

  it('counts active renders and finds stalled ones', async () => {
    const active = await repo.countActiveRenders();
    await repo.createRender({ ...base, id: 'rnd_stall' });
    expect(await repo.countActiveRenders()).toBe(active + 1);
    expect((await repo.findStalled(1000)).map((r) => r.id)).not.toContain('rnd_stall');
    clock += 5000;
    expect((await repo.findStalled(1000)).map((r) => r.id)).toContain('rnd_stall');
    const tick = await repo.forceTick('rnd_stall');
    expect(tick).toBe(1);
    expect((await repo.findStalled(1000)).map((r) => r.id)).not.toContain('rnd_stall');
  });

  it('requestCancel sets the flag; markCancelled is final', async () => {
    await repo.createRender({ ...base, id: 'rnd_c' });
    expect((await repo.requestCancel('rnd_c'))?.cancelRequested).toBe(true);
    await repo.markCancelled('rnd_c');
    expect((await repo.getRender('rnd_c'))?.state).toBe('cancelled');
    expect(await repo.requestCancel('missing')).toBeNull();
  });

  it('lists renders of a project newest first', async () => {
    clock += 1;
    await repo.createRender({ ...base, id: 'rnd_l2' });
    const list = await repo.listRenders('p1', 100);
    expect(list[0]?.id).toBe('rnd_l2');
  });
});
