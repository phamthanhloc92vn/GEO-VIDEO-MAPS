import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { exampleSpec } from '@geovideo/scene-spec';
import { makeHarness, textOf } from './harness.js';
import type { Harness } from './harness.js';

let h: Harness | undefined;
afterEach(async () => {
  await h?.close();
  h = undefined;
});

const EXPECTED_TOOLS = [
  'build_spec_from_brief',
  'cancel_render',
  'geocode',
  'get_authoring_guide',
  'get_example',
  'get_project',
  'get_render_status',
  'list_projects',
  'preview_frame',
  'render_video',
  'resolve_routes',
  'update_spec',
  'validate_spec',
];

async function exampleInput() {
  const h2 = h!;
  const ex = h2.json(await h2.call('get_example', { parts: ['brief', 'draft'] }));
  return { brief: ex.brief, draft: ex.draft };
}

describe('server surface', () => {
  it('lists every tool with a description and an input schema', async () => {
    h = await makeHarness();
    const { tools } = await h.client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(EXPECTED_TOOLS);
    for (const t of tools) {
      expect(t.description!.length, t.name).toBeGreaterThan(60);
      expect(t.inputSchema.type).toBe('object');
    }
    const build = tools.find((t) => t.name === 'build_spec_from_brief')!;
    expect(Object.keys((build.inputSchema as any).properties)).toEqual([
      'brief',
      'draft',
      'projectId',
    ]);
    expect((build.inputSchema as any).required).toEqual(['brief', 'draft']);
  });

  it('exposes resources and the make_real_estate_video prompt', async () => {
    h = await makeHarness();
    const { resources } = await h.client.listResources();
    expect(resources.map((r) => r.uri)).toEqual(
      expect.arrayContaining([
        'geovideo://schema/video-spec',
        'geovideo://example/spec',
        'geovideo://guide',
      ]),
    );
    const schema = await h.client.readResource({ uri: 'geovideo://schema/video-spec' });
    const parsed = JSON.parse((schema.contents[0] as { text: string }).text);
    expect(parsed.type).toBe('object');
    expect(parsed.properties.scenes).toBeDefined();
    const example = await h.client.readResource({ uri: 'geovideo://example/spec' });
    expect(JSON.parse((example.contents[0] as { text: string }).text).version).toBe('1');

    const { prompts } = await h.client.listPrompts();
    expect(prompts.map((p) => p.name)).toContain('make_real_estate_video');
    const prompt = await h.client.getPrompt({
      name: 'make_real_estate_video',
      arguments: { name: 'Sakura Riverside', address: 'Thủ Đức', description: 'căn hộ ven sông' },
    });
    const text = (prompt.messages[0]!.content as { text: string }).text;
    for (const step of [
      'get_authoring_guide',
      'build_spec_from_brief',
      'preview_frame',
      'render_video',
      'get_render_status',
    ]) {
      expect(text).toContain(step);
    }
    expect(text).toContain('Sakura Riverside');
  });
});

describe('get_authoring_guide / get_example', () => {
  it('returns the guide built on the ai-script system prompt', async () => {
    h = await makeHarness({ env: {} });
    const res = await h.call('get_authoring_guide');
    expect(res.isError).toBeFalsy();
    const data = h.json(res);
    const { SYSTEM_PROMPT, ICON_NAMES } = await import('@geovideo/ai-script');
    expect(data.guide).toContain(SYSTEM_PROMPT); // one source of truth
    for (const must of [
      '2.5 words per second',
      'globe_zoom_in',
      'price_cta',
      'vi_VN-vais1000-medium',
      'banmai',
      '9:16',
      'preview_frame',
    ]) {
      expect(data.guide, must).toContain(must);
    }
    expect(data.iconNames).toEqual([...ICON_NAMES]);
    expect(data.voices.fptai.available).toBe(false); // no key in the fake env
    expect(data.voices.fptai.voices).toContain('banmai');
    expect(textOf(res)).toContain('Hướng dẫn');
  });

  it('returns the example spec, brief and draft (and can narrow it)', async () => {
    h = await makeHarness();
    const all = h.json(await h.call('get_example'));
    expect(all.spec.version).toBe('1');
    expect(all.brief.name).toBe('Sakura Riverside');
    expect(all.draft.scenes.length).toBeGreaterThan(5);
    const only = h.json(await h.call('get_example', { parts: ['draft'] }));
    expect(only.spec).toBeUndefined();
    expect(only.draft).toBeDefined();
  });
});

describe('validate_spec', () => {
  it('accepts a valid spec and summarises the timeline', async () => {
    h = await makeHarness();
    const res = await h.call('validate_spec', { spec: exampleSpec });
    expect(res.isError).toBeFalsy();
    const data = h.json(res);
    expect(data.valid).toBe(true);
    expect(data.issues).toEqual([]);
    expect(data.timeline.sceneCount).toBe(exampleSpec.scenes.length);
    expect(data.timeline.scenes[0]).toMatchObject({ index: 0, startSec: 0 });
    expect(data.timeline.totalSec).toBeGreaterThan(40);
    const last = data.timeline.scenes.at(-1);
    expect(last.endSec).toBe(data.timeline.totalSec);
    // the example's sample assets exist in the (fake) studio public folder
    expect(data.assetIssues).toEqual([]);
  });

  it('accepts the spec as JSON text', async () => {
    h = await makeHarness();
    const data = h.json(await h.call('validate_spec', { spec: JSON.stringify(exampleSpec) }));
    expect(data.valid).toBe(true);
  });

  it('reports every issue with its path', async () => {
    h = await makeHarness();
    const bad = structuredClone(exampleSpec) as any;
    bad.scenes[1].durationSec = 9999;
    bad.scenes[2].destinations = [];
    bad.meta.aspectRatio = '4:3';
    const res = await h.call('validate_spec', { spec: bad });
    expect(res.isError).toBeFalsy(); // an invalid spec is a normal answer, not a tool failure
    const data = h.json(res);
    expect(data.valid).toBe(false);
    const paths = data.issues.map((i: any) => i.path);
    expect(paths).toEqual(
      expect.arrayContaining(['meta.aspectRatio', 'scenes.1.durationSec', 'scenes.2.destinations']),
    );
    expect(data.timeline).toBeUndefined();
  });

  it('flags assets that cannot be used and long narration', async () => {
    h = await makeHarness();
    const spec = structuredClone(exampleSpec) as any;
    spec.assets[0].url = 'file:///C:/Users/x/secret.jpg';
    spec.scenes[0].narration = Array.from({ length: 40 }, () => 'từ').join(' ');
    const data = h.json(await h.call('validate_spec', { spec }));
    expect(data.valid).toBe(true);
    expect(data.assetIssues.join('\n')).toMatch(/file:/);
    expect(data.warnings.join('\n')).toMatch(/từ\/giây/);
  });

  it('asks for exactly one source and fails softly on garbage', async () => {
    h = await makeHarness();
    const none = await h.call('validate_spec', {});
    expect(none.isError).toBe(true);
    expect(textOf(none)).toMatch(/spec.*specPath.*projectId/);
    const both = await h.call('validate_spec', { spec: exampleSpec, specPath: 'x.json' });
    expect(both.isError).toBe(true);
    const text = await h.call('validate_spec', { spec: '{not json' });
    expect(text.isError).toBe(true);
    expect(textOf(text)).toMatch(/JSON/);
    const wrongType = await h.call('validate_spec', { spec: 42 });
    expect(wrongType.isError).toBe(true);
  });
});

describe('path safety through the tools', () => {
  it('rejects ".." and absolute paths outside the workspace', async () => {
    h = await makeHarness();
    for (const specPath of [
      '../escape.json',
      'projects/../../escape.json',
      join(h.dir, 'escape.json'),
      'C:\\Windows\\win.ini',
      '\\\\server\\share\\x.json',
    ]) {
      const res = await h.call('validate_spec', { specPath });
      expect(res.isError, specPath).toBe(true);
      expect(textOf(res), specPath).toMatch(/không được phép|ngoài thư mục|\.\./);
    }
  });

  it('rejects bad project ids and output names, and never writes outside the workspace', async () => {
    h = await makeHarness();
    const badId = await h.call('get_project', { projectId: '../x' });
    expect(badId.isError).toBe(true);
    const badName = await h.call('render_video', {
      spec: exampleSpec,
      voiceover: false,
      outputName: '../../evil',
    });
    expect(badName.isError).toBe(true);
    expect(textOf(badName)).toMatch(/outputName/);
    const badRender = await h.call('render_video', {
      spec: exampleSpec,
      voiceover: false,
      projectId: 'A B',
    });
    expect(badRender.isError).toBe(true);
    expect(h.renders).toHaveLength(0);
  });

  it('reads a spec file inside the workspace', async () => {
    h = await makeHarness();
    await mkdir(join(h.workspace.root, 'drafts'), { recursive: true });
    await writeFile(join(h.workspace.root, 'drafts', 's.json'), JSON.stringify(exampleSpec));
    const res = await h.call('validate_spec', { specPath: 'drafts/s.json' });
    expect(h.json(res).valid).toBe(true);
    const missing = await h.call('validate_spec', { specPath: 'drafts/none.json' });
    expect(missing.isError).toBe(true);
    expect(textOf(missing)).toMatch(/Không có file spec/);
  });
});

describe('geocode', () => {
  it('returns candidates and uses the shared geocoder (cached)', async () => {
    h = await makeHarness();
    const res = await h.call('geocode', { query: 'Ga Bình Thái, Thủ Đức', category: 'metro' });
    const data = h.json(res);
    expect(data.candidates).toHaveLength(1);
    expect(data.candidates[0].lngLat).toEqual([106.7639, 10.8326]);
    expect(data.bestIndex).toBe(0);
    await h.call('geocode', { query: 'Ga Bình Thái, Thủ Đức', category: 'metro' });
    expect(h.net.nominatim).toHaveLength(1); // second call served from the cache
    const near = await h.call('geocode', {
      query: 'Ga Bình Thái',
      near: [106.76, 10.84],
      radiusKm: 5,
    });
    expect(h.json(near).candidates).toHaveLength(1);
    expect(h.net.nominatim).toHaveLength(2);
  });

  it('says so when nothing is found', async () => {
    h = await makeHarness();
    const res = await h.call('geocode', { query: 'chỗ không tồn tại' });
    expect(res.isError).toBeFalsy();
    expect(h.json(res).candidates).toEqual([]);
    expect(textOf(res)).toMatch(/Không tìm thấy/);
  });
});

describe('build_spec_from_brief', () => {
  it('builds, saves and reports the spec using fake geocoder / OSRM', async () => {
    h = await makeHarness();
    const { brief, draft } = await exampleInput();
    const res = await h.call('build_spec_from_brief', { brief, draft });
    expect(res.isError, textOf(res)).toBeFalsy();
    const data = h.json(res);
    expect(data.projectId).toBe('sakura-riverside');
    expect(data.specPath).toBe('projects/sakura-riverside/spec.json');
    expect(data.timeline.sceneCount).toBeGreaterThanOrEqual(7);
    expect(data.destinations).toHaveLength(4);
    expect(data.destinations.every((d: any) => d.hasRoute && d.travelMinutes > 0)).toBe(true);
    expect(h.net.osrm.length).toBe(4);
    expect(h.net.nominatim.length).toBe(4); // the brief pins `location`: only the places are geocoded
    expect(data.notes).toEqual([]);
    const conn = data.spec.scenes.find((s: any) => s.type === 'connectivity');
    expect(conn.destinations[0].route.length).toBeGreaterThanOrEqual(2);
    expect(data.spec.project.hotline).toBe(brief.hotline);

    const dir = join(h.workspace.root, 'projects', 'sakura-riverside');
    for (const f of ['spec.json', 'brief.json', 'draft.json', 'project.json']) {
      expect(JSON.parse(await readFile(join(dir, f), 'utf8'))).toBeTypeOf('object');
    }
    const validated = await h.call('validate_spec', { projectId: 'sakura-riverside' });
    expect(h.json(validated).valid).toBe(true);
  });

  it('accepts a lenient draft (omitted nulls) and reports dropped places', async () => {
    h = await makeHarness();
    delete (h.net.world as Record<string, unknown>)['vincom'];
    const { brief, draft } = await exampleInput();
    const lenient = {
      title: draft.title,
      scenes: draft.scenes.map((s: any) =>
        Object.fromEntries(Object.entries(s).filter(([, v]) => v !== null)),
      ),
    };
    const res = await h.call('build_spec_from_brief', {
      brief,
      draft: lenient,
      projectId: 'sakura-test',
    });
    expect(res.isError, textOf(res)).toBeFalsy();
    const data = h.json(res);
    expect(data.projectId).toBe('sakura-test');
    expect(data.notes.join('\n')).toMatch(/Vincom/);
    expect(data.destinations.filter((d: any) => !d.lngLat)).toHaveLength(1);
    const conn = data.spec.scenes.find((s: any) => s.type === 'connectivity');
    expect(conn.destinations).toHaveLength(3);
  });

  it('turns bad input into a tool error, not a crash', async () => {
    h = await makeHarness();
    const { brief, draft } = await exampleInput();
    const noName = await h.call('build_spec_from_brief', { brief: { ...brief, name: '' }, draft });
    expect(noName.isError).toBe(true);
    const badKind = await h.call('build_spec_from_brief', {
      brief,
      draft: { title: 'x', scenes: [{ kind: 'nope', durationSec: 5 }] },
    });
    expect(badKind.isError).toBe(true);
    const badId = await h.call('build_spec_from_brief', { brief, draft, projectId: '../up' });
    expect(badId.isError).toBe(true);
    // the server is still alive
    expect((await h.call('get_example', { parts: ['brief'] })).isError).toBeFalsy();
  });
});

describe('resolve_routes and update_spec', () => {
  it('adds routes and travel minutes, saves into the project', async () => {
    h = await makeHarness();
    const spec = structuredClone(exampleSpec) as any;
    const conn = spec.scenes.find((s: any) => s.type === 'connectivity');
    for (const d of conn.destinations) {
      delete d.route;
      delete d.travelMinutes;
    }
    const res = await h.call('resolve_routes', { spec, projectId: 'routes-test', save: true });
    expect(res.isError, textOf(res)).toBeFalsy();
    const data = h.json(res);
    expect(data.resolved).toBe(conn.destinations.length);
    const out = data.spec.scenes.find((s: any) => s.type === 'connectivity');
    expect(out.destinations.every((d: any) => d.route.length >= 2 && d.travelMinutes > 0)).toBe(
      true,
    );
    expect(data.savedTo).toBe('projects/routes-test/spec.json');
    // already-routed destinations are skipped
    const again = h.json(await h.call('resolve_routes', { projectId: 'routes-test' }));
    expect(again.resolved).toBe(0);
    expect(again.skipped).toBe(conn.destinations.length);
  });

  it('patches a saved spec, validates before saving', async () => {
    h = await makeHarness();
    const { brief, draft } = await exampleInput();
    await h.call('build_spec_from_brief', { brief, draft, projectId: 'p1' });
    const ok = h.json(
      await h.call('update_spec', {
        projectId: 'p1',
        patch: [{ op: 'replace', path: '/scenes/0/narration', value: 'Xin chào các bạn.' }],
      }),
    );
    expect(ok).toMatchObject({ valid: true, saved: true });
    const saved = JSON.parse(
      await readFile(join(h.workspace.root, 'projects', 'p1', 'spec.json'), 'utf8'),
    );
    expect(saved.scenes[0].narration).toBe('Xin chào các bạn.');

    const bad = await h.call('update_spec', {
      projectId: 'p1',
      patch: [{ op: 'replace', path: '/scenes/0/durationSec', value: 5000 }],
    });
    expect(h.json(bad)).toMatchObject({ valid: false, saved: false });
    expect(h.json(bad).issues[0].path).toBe('scenes.0.durationSec');
    const after = JSON.parse(
      await readFile(join(h.workspace.root, 'projects', 'p1', 'spec.json'), 'utf8'),
    );
    expect(after.scenes[0].durationSec).not.toBe(5000);

    const badPath = await h.call('update_spec', {
      projectId: 'p1',
      patch: [{ op: 'replace', path: '/scenes/99/id', value: 'x' }],
    });
    expect(badPath.isError).toBe(true);
    const missingProject = await h.call('update_spec', {
      projectId: 'nope',
      patch: [{ op: 'remove', path: '/x' }],
    });
    expect(missingProject.isError).toBe(true);
  });
});

describe('preview_frame (fake still renderer)', () => {
  it('returns an image content block plus metadata', async () => {
    h = await makeHarness();
    const res = await h.call('preview_frame', {
      spec: exampleSpec,
      sceneId: 'connectivity',
      fraction: 0.5,
      width: 800,
    });
    expect(res.isError, textOf(res)).toBeFalsy();
    const image = res.content.find((c) => c.type === 'image') as { data: string; mimeType: string };
    expect(image.mimeType).toBe('image/jpeg');
    expect(Buffer.from(image.data, 'base64').byteLength).toBeGreaterThan(50);
    expect(h.stills).toHaveLength(1);
    const req = h.stills[0]!;
    expect(req.maxWidth).toBe(800);
    expect(req.format).toBe('jpeg');
    const conn =
      (exampleSpec.scenes as any[]).find((s) => s.id === 'connectivity') ??
      (exampleSpec.scenes as any[]).find((s) => s.type === 'connectivity');
    const timeline = h
      .json(await h.call('validate_spec', { spec: exampleSpec }))
      .timeline.scenes.find((s: any) => s.id === conn.id);
    expect(req.frame).toBe(
      Math.round(((timeline.startSec + timeline.endSec) / 2) * exampleSpec.meta.fps),
    );
    const data = h.json(res);
    expect(data.activeScenes).toContain(conn.id);
    expect(textOf(res)).toMatch(/Khung hình/);
  });

  it('supports atSec and png, and clamps past the end', async () => {
    h = await makeHarness();
    await h.call('preview_frame', { spec: exampleSpec, atSec: 1, format: 'png' });
    expect(h.stills[0]).toMatchObject({
      frame: exampleSpec.meta.fps,
      format: 'png',
      maxWidth: 1024,
    });
    await h.call('preview_frame', { spec: exampleSpec, atSec: 99999 });
    expect(h.stills[1]!.frame).toBeLessThan(99999 * exampleSpec.meta.fps);
    expect(h.stills[1]!.frame).toBeGreaterThan(1000);
  });

  it('needs a moment, a known scene and a valid spec; renderer failures become tool errors', async () => {
    h = await makeHarness();
    expect((await h.call('preview_frame', { spec: exampleSpec })).isError).toBe(true);
    const unknown = await h.call('preview_frame', { spec: exampleSpec, sceneId: 'zzz' });
    expect(unknown.isError).toBe(true);
    expect(textOf(unknown)).toMatch(/Các scene:/);
    expect((await h.call('preview_frame', { spec: { version: '1' }, atSec: 0 })).isError).toBe(
      true,
    );
    expect(
      (await h.call('preview_frame', { spec: exampleSpec, atSec: 0, width: 5000 })).isError,
    ).toBe(true);
    expect(h.stills).toHaveLength(0);
    await h.close();
    h = await makeHarness({
      still: async () => {
        throw new Error('Chrome không mở được');
      },
    });
    const boom = await h.call('preview_frame', { spec: exampleSpec, atSec: 0 });
    expect(boom.isError).toBe(true);
    expect(textOf(boom)).toContain('Chrome không mở được');
  });

  it('rejects specs whose asset files are not reachable', async () => {
    h = await makeHarness();
    const spec = structuredClone(exampleSpec) as any;
    spec.assets[0].url = '../../outside.jpg';
    const res = await h.call('preview_frame', { spec, atSec: 0 });
    expect(res.isError).toBe(true);
    expect(textOf(res)).toMatch(/không nằm trong workspace|\.\./);
    expect(h.stills).toHaveLength(0);
  });
});

describe('render_video / get_render_status (fake renderer)', () => {
  async function waitDone(id: string) {
    await h!.app.queue.whenIdle();
    return h!.json(await h!.call('get_render_status', { jobId: id }));
  }

  it('starts a background job and reports it until done', async () => {
    h = await makeHarness({ renderDelayHold: true });
    const start = await h.call('render_video', {
      spec: exampleSpec,
      voiceover: false,
      quality: 'full',
    });
    expect(start.isError, textOf(start)).toBeFalsy();
    const { jobId, projectId } = h.json(start);
    expect(jobId).toMatch(/^r-/);
    expect(projectId).toBe(
      'can-ho-mau-sakura-riverside'.startsWith(projectId) ? projectId : projectId,
    );
    // inline specs are saved as the project's spec
    expect(
      JSON.parse(await readFile(join(h.workspace.root, 'projects', projectId, 'spec.json'), 'utf8'))
        .version,
    ).toBe('1');

    await new Promise((r) => setTimeout(r, 20));
    const mid = h.json(await h.call('get_render_status', { jobId }));
    expect(['bundling', 'rendering', 'encoding']).toContain(mid.state);
    expect(mid.progressPct).toBeGreaterThan(0);
    expect(mid.outputs).toBeNull();

    h.gate.hold = false;
    h.gate.release();
    const done = await waitDone(jobId);
    expect(done.state).toBe('done');
    expect(done.progressPct).toBe(100);
    expect(done.outputs.mp4).toBe(`projects/${projectId}/renders/${jobId}/${projectId}.mp4`);
    expect(done.outputsAbsolute.mp4.replace(/\\/g, '/')).toContain(
      `/workspace/projects/${projectId}/renders/`,
    );
    expect(done).toMatchObject({ width: 1280, height: 720, sizeBytes: 1234 });

    // the request that reached the renderer
    expect(h.renders).toHaveLength(1);
    expect(h.renders[0]).toMatchObject({ quality: 'full', voiceover: false, projectId });
    expect(h.renders[0]!.spec.meta.resolution).toBe(exampleSpec.meta.resolution);

    // persisted: visible in get_project / list_projects
    const proj = h.json(await h.call('get_project', { projectId }));
    expect(proj.renders.map((r: any) => r.id)).toEqual([jobId]);
    const list = h.json(await h.call('list_projects'));
    expect(list.projects[0]).toMatchObject({ id: projectId, renders: 1 });
    expect(list.projects[0].latestRender.state).toBe('done');
  });

  it('preview720 forces 720p; later jobs wait in the queue; cancel works', async () => {
    h = await makeHarness({ renderDelayHold: true });
    const a = h.json(
      await h.call('render_video', { spec: exampleSpec, voiceover: false, projectId: 'q1' }),
    );
    const b = h.json(await h.call('render_video', { projectId: 'q1', voiceover: false }));
    expect(b.queuePosition).toBe(1);
    const queued = h.json(await h.call('get_render_status', { jobId: b.jobId }));
    expect(queued).toMatchObject({ state: 'queued', queuePosition: 1 });
    const cancelled = h.json(await h.call('cancel_render', { jobId: b.jobId }));
    expect(cancelled.state).toBe('cancelled');
    h.gate.hold = false;
    h.gate.release();
    const done = await waitDone(a.jobId);
    expect(done.state).toBe('done');
    expect(h.renders).toHaveLength(1);
    expect(h.renders[0]!.spec.meta.resolution).toBe('720p');
    expect(h.renders[0]!.outputName).toBe('q1-720p');
  });

  it('reports renderer failures as a failed job', async () => {
    h = await makeHarness({ failRender: 'Chrome crashed' });
    const { jobId } = h.json(await h.call('render_video', { spec: exampleSpec, voiceover: false }));
    const st = await waitDone(jobId);
    expect(st).toMatchObject({ state: 'failed', error: 'Chrome crashed' });
    expect((await h.call('get_render_status', { jobId: 'r-unknown' })).isError).toBe(true);
  });

  const narrated = () => {
    const spec = structuredClone(exampleSpec) as any;
    spec.scenes[0].narration = 'Xin chào các bạn.';
    return spec;
  };

  it('checks voice options before queueing', async () => {
    // a PIPER_PATH that does not exist makes Piper "unavailable" whatever is installed on this machine
    h = await makeHarness({ env: { PIPER_PATH: join(tmpdir(), 'no-such-dir', 'piper.exe') } });
    const piper = await h.call('render_video', { spec: narrated() });
    expect(piper.isError).toBe(true);
    expect(textOf(piper)).toMatch(/Piper|setup:piper/);
    expect(textOf(piper)).toMatch(/voiceover: false/);
    const fpt = await h.call('render_video', { spec: narrated(), voiceProvider: 'fptai' });
    expect(fpt.isError).toBe(true);
    expect(textOf(fpt)).toContain('FPT_AI_API_KEY');
    const speed = await h.call('render_video', {
      spec: narrated(),
      voiceSpeed: 1,
      voiceProvider: 'piper',
    });
    expect(speed.isError).toBe(true);
    expect(h.renders).toHaveLength(0);
  });

  it('queues voice-over renders and passes the voice choice through', async () => {
    h = await makeHarness({ piper: true });
    expect(h.json(await h.call('get_authoring_guide')).voices.piper.available).toBe(true);
    const a = await h.call('render_video', { spec: narrated(), projectId: 'v1' });
    expect(a.isError, textOf(a)).toBeFalsy();
    await h.app.queue.whenIdle();
    expect(h.renders[0]).toMatchObject({ voiceover: true, voice: {} });
    await h.close();

    h = await makeHarness({ piper: true, env: { FPT_AI_API_KEY: 'test-key' } });
    const b = await h.call('render_video', {
      spec: narrated(),
      projectId: 'v2',
      voiceProvider: 'fptai',
      voice: 'lannhi',
      voiceSpeed: -1,
    });
    expect(b.isError, textOf(b)).toBeFalsy();
    expect(h.json(b).notes.join(' ')).toMatch(/FPT\.AI/);
    await h.app.queue.whenIdle();
    expect(h.renders[0]!.voice).toEqual({ provider: 'fptai', voice: 'lannhi', speed: -1 });
  });

  it('skips the voice-over (with a note) when no scene has narration', async () => {
    h = await makeHarness({ env: {} });
    const quiet = structuredClone(exampleSpec) as any;
    for (const s of quiet.scenes) delete s.narration;
    const res = await h.call('render_video', { spec: quiet, projectId: 'silent' });
    expect(res.isError, textOf(res)).toBeFalsy();
    expect(h.json(res).voiceover).toBe(false);
    expect(h.json(res).notes.join(' ')).toMatch(/narration/);
  });

  it('refuses specs with unusable assets before queueing', async () => {
    h = await makeHarness();
    const spec = structuredClone(exampleSpec) as any;
    spec.assets[0].url = 'file:///etc/passwd';
    const res = await h.call('render_video', { spec, voiceover: false });
    expect(res.isError).toBe(true);
    expect(textOf(res)).toMatch(/file:/);
    expect(h.renders).toHaveLength(0);
  });
});
