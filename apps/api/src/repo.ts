import type {
  Asset,
  AssetKind,
  Project,
  QualityId,
  Render,
  RenderInfo,
  RenderState,
} from './models.js';

interface ProjectRow {
  id: string;
  name: string;
  spec: string;
  brief: string | null;
  created_at: number;
  updated_at: number;
}
interface AssetRow {
  id: string;
  project_id: string;
  kind: AssetKind;
  source: 'upload' | 'generated';
  name: string | null;
  r2_key: string;
  content_type: string;
  size_bytes: number;
  created_at: number;
}
interface RenderRow {
  id: string;
  project_id: string;
  state: RenderState;
  progress: number;
  stage: string | null;
  backend: string;
  quality: QualityId;
  voiceover: number;
  voice_provider: string | null;
  voice: string | null;
  voice_speed: number | null;
  spec: string;
  voiced_spec: string | null;
  tick: number;
  cancel_requested: number;
  backend_handle: string | null;
  lambda_render_id: string | null;
  lambda_bucket: string | null;
  mp4_key: string | null;
  srt_key: string | null;
  preview_key: string | null;
  info: string | null;
  error_code: string | null;
  error: string | null;
  created_at: number;
  updated_at: number;
  started_at: number | null;
  finished_at: number | null;
  deadline_at: number;
}

const parseJson = <T>(text: string | null): T | null =>
  text === null ? null : (JSON.parse(text) as T);

const toProject = (r: ProjectRow): Project => ({
  id: r.id,
  name: r.name,
  spec: JSON.parse(r.spec) as unknown,
  brief: parseJson(r.brief),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const toAsset = (r: AssetRow): Asset => ({
  id: r.id,
  projectId: r.project_id,
  kind: r.kind,
  source: r.source,
  name: r.name,
  r2Key: r.r2_key,
  contentType: r.content_type,
  sizeBytes: r.size_bytes,
  createdAt: r.created_at,
});
const toRender = (r: RenderRow): Render => ({
  id: r.id,
  projectId: r.project_id,
  state: r.state,
  progress: r.progress,
  stage: r.stage,
  backend: r.backend,
  quality: r.quality,
  voiceover: r.voiceover === 1,
  voiceProvider: r.voice_provider,
  voice: r.voice,
  voiceSpeed: r.voice_speed,
  spec: JSON.parse(r.spec) as unknown,
  voicedSpec: parseJson(r.voiced_spec),
  tick: r.tick,
  cancelRequested: r.cancel_requested === 1,
  backendHandle: parseJson(r.backend_handle),
  lambdaRenderId: r.lambda_render_id,
  lambdaBucket: r.lambda_bucket,
  mp4Key: r.mp4_key,
  srtKey: r.srt_key,
  previewKey: r.preview_key,
  info: parseJson<RenderInfo>(r.info),
  errorCode: r.error_code,
  error: r.error,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  startedAt: r.started_at,
  finishedAt: r.finished_at,
  deadlineAt: r.deadline_at,
});

const TERMINAL_SQL = `('done', 'failed', 'cancelled')`;
const ACTIVE_SQL = `('queued', 'voiceover', 'rendering')`;

export interface NewRender {
  id: string;
  projectId: string;
  backend: string;
  quality: QualityId;
  voiceover: boolean;
  voiceProvider: string | null;
  voice: string | null;
  voiceSpeed: number | null;
  spec: unknown;
  deadlineAt: number;
}

export interface RenderProgressPatch {
  progress?: number;
  stage?: string | null;
  state?: RenderState;
}

/** All SQL of the API. Timestamps are unix ms from the injected clock. */
export class Repo {
  constructor(
    private readonly db: D1Database,
    private readonly now: () => number = Date.now,
  ) {}

  // ------------------------------------------------------------- projects
  async createProject(p: {
    id: string;
    name: string;
    spec: unknown;
    brief: unknown | null;
  }): Promise<Project> {
    const t = this.now();
    await this.db
      .prepare(
        'INSERT INTO projects (id, name, spec, brief, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .bind(
        p.id,
        p.name,
        JSON.stringify(p.spec),
        p.brief === null ? null : JSON.stringify(p.brief),
        t,
        t,
      )
      .run();
    return { id: p.id, name: p.name, spec: p.spec, brief: p.brief, createdAt: t, updatedAt: t };
  }

  async getProject(id: string): Promise<Project | null> {
    const row = await this.db
      .prepare('SELECT * FROM projects WHERE id = ?')
      .bind(id)
      .first<ProjectRow>();
    return row ? toProject(row) : null;
  }

  async projectExists(id: string): Promise<boolean> {
    const row = await this.db.prepare('SELECT 1 AS x FROM projects WHERE id = ?').bind(id).first();
    return row !== null;
  }

  async listProjects(
    limit: number,
    offset: number,
  ): Promise<{ id: string; name: string; createdAt: number; updatedAt: number }[]> {
    const { results } = await this.db
      .prepare(
        'SELECT id, name, created_at, updated_at FROM projects ORDER BY updated_at DESC, id LIMIT ? OFFSET ?',
      )
      .bind(limit, offset)
      .all<Pick<ProjectRow, 'id' | 'name' | 'created_at' | 'updated_at'>>();
    return results.map((r) => ({
      id: r.id,
      name: r.name,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  async updateProject(
    id: string,
    patch: { name?: string; spec?: unknown; brief?: unknown | null },
  ): Promise<Project | null> {
    const sets: string[] = [];
    const values: unknown[] = [];
    if (patch.name !== undefined) {
      sets.push('name = ?');
      values.push(patch.name);
    }
    if (patch.spec !== undefined) {
      sets.push('spec = ?');
      values.push(JSON.stringify(patch.spec));
    }
    if (patch.brief !== undefined) {
      sets.push('brief = ?');
      values.push(patch.brief === null ? null : JSON.stringify(patch.brief));
    }
    sets.push('updated_at = ?');
    values.push(this.now());
    const res = await this.db
      .prepare(`UPDATE projects SET ${sets.join(', ')} WHERE id = ?`)
      .bind(...values, id)
      .run();
    if (!res.meta.changes) return null;
    return this.getProject(id);
  }

  // --------------------------------------------------------------- assets
  async createAsset(a: Omit<Asset, 'createdAt'>): Promise<Asset> {
    const t = this.now();
    await this.db
      .prepare(
        'INSERT INTO assets (id, project_id, kind, source, name, r2_key, content_type, size_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(a.id, a.projectId, a.kind, a.source, a.name, a.r2Key, a.contentType, a.sizeBytes, t)
      .run();
    return { ...a, createdAt: t };
  }

  async getAsset(id: string): Promise<Asset | null> {
    const row = await this.db
      .prepare('SELECT * FROM assets WHERE id = ?')
      .bind(id)
      .first<AssetRow>();
    return row ? toAsset(row) : null;
  }

  async listAssets(projectId: string): Promise<Asset[]> {
    const { results } = await this.db
      .prepare('SELECT * FROM assets WHERE project_id = ? AND source = ? ORDER BY created_at, id')
      .bind(projectId, 'upload')
      .all<AssetRow>();
    return results.map(toAsset);
  }

  /** Assets of one project by id (ids of other projects are simply missing from the result). */
  async getAssetsByIds(projectId: string, ids: readonly string[]): Promise<Map<string, Asset>> {
    const out = new Map<string, Asset>();
    if (ids.length === 0) return out;
    const unique = [...new Set(ids)];
    // D1 allows 100 bound parameters per statement
    for (let i = 0; i < unique.length; i += 90) {
      const chunk = unique.slice(i, i + 90);
      const { results } = await this.db
        .prepare(
          `SELECT * FROM assets WHERE project_id = ? AND id IN (${chunk.map(() => '?').join(',')})`,
        )
        .bind(projectId, ...chunk)
        .all<AssetRow>();
      for (const r of results) out.set(r.id, toAsset(r));
    }
    return out;
  }

  // -------------------------------------------------------------- renders
  async createRender(r: NewRender): Promise<void> {
    const t = this.now();
    await this.db
      .prepare(
        `INSERT INTO renders (id, project_id, state, progress, stage, backend, quality, voiceover, voice_provider, voice, voice_speed,
           spec, tick, created_at, updated_at, deadline_at)
         VALUES (?, ?, 'queued', 0, 'Đang chờ trong hàng đợi', ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
      )
      .bind(
        r.id,
        r.projectId,
        r.backend,
        r.quality,
        r.voiceover ? 1 : 0,
        r.voiceProvider,
        r.voice,
        r.voiceSpeed,
        JSON.stringify(r.spec),
        t,
        t,
        r.deadlineAt,
      )
      .run();
  }

  async getRender(id: string): Promise<Render | null> {
    const row = await this.db
      .prepare('SELECT * FROM renders WHERE id = ?')
      .bind(id)
      .first<RenderRow>();
    return row ? toRender(row) : null;
  }

  async listRenders(projectId: string, limit: number): Promise<Render[]> {
    const { results } = await this.db
      .prepare('SELECT * FROM renders WHERE project_id = ? ORDER BY created_at DESC, id LIMIT ?')
      .bind(projectId, limit)
      .all<RenderRow>();
    return results.map(toRender);
  }

  /** Newest render (state only, no spec snapshots) of each given project. */
  async latestRenders(
    projectIds: string[],
  ): Promise<Map<string, { id: string; state: RenderState; progress: number; updatedAt: number }>> {
    const out = new Map<
      string,
      { id: string; state: RenderState; progress: number; updatedAt: number }
    >();
    if (projectIds.length === 0) return out;
    const marks = projectIds.map(() => '?').join(',');
    const { results } = await this.db
      .prepare(
        `SELECT r.project_id, r.id, r.state, r.progress, r.updated_at FROM renders r
         WHERE r.project_id IN (${marks})
           AND r.id = (SELECT id FROM renders x WHERE x.project_id = r.project_id
                       ORDER BY x.created_at DESC, x.id LIMIT 1)`,
      )
      .bind(...projectIds)
      .all<{
        project_id: string;
        id: string;
        state: RenderState;
        progress: number;
        updated_at: number;
      }>();
    for (const r of results) {
      out.set(r.project_id, {
        id: r.id,
        state: r.state,
        progress: r.progress,
        updatedAt: r.updated_at,
      });
    }
    return out;
  }

  async countActiveRenders(): Promise<number> {
    const row = await this.db
      .prepare(`SELECT COUNT(*) AS n FROM renders WHERE state IN ${ACTIVE_SQL}`)
      .first<{ n: number }>();
    return row?.n ?? 0;
  }

  /**
   * Claims the live queue message: succeeds only when `tick` is still the expected one, and bumps it.
   * A second delivery of the same message (or a stale one) gets false and must be dropped.
   */
  async claimTick(id: string, expectedTick: number): Promise<boolean> {
    const res = await this.db
      .prepare(
        `UPDATE renders SET tick = tick + 1, updated_at = ? WHERE id = ? AND tick = ? AND state NOT IN ${TERMINAL_SQL}`,
      )
      .bind(this.now(), id, expectedTick)
      .run();
    return (res.meta.changes ?? 0) > 0;
  }

  /** Bumps the tick unconditionally (used by the reaper to restart a render whose message was lost). */
  async forceTick(id: string): Promise<number | null> {
    const row = await this.db
      .prepare(
        `UPDATE renders SET tick = tick + 1, updated_at = ? WHERE id = ? AND state NOT IN ${TERMINAL_SQL} RETURNING tick`,
      )
      .bind(this.now(), id)
      .first<{ tick: number }>();
    return row?.tick ?? null;
  }

  /** Renders that are not finished and have not been touched for `idleMs` (lost queue message). */
  async findStalled(idleMs: number, limit = 50): Promise<Render[]> {
    const { results } = await this.db
      .prepare(
        `SELECT * FROM renders WHERE state IN ${ACTIVE_SQL} AND updated_at < ? ORDER BY updated_at LIMIT ?`,
      )
      .bind(this.now() - idleMs, limit)
      .all<RenderRow>();
    return results.map(toRender);
  }

  async updateProgress(id: string, patch: RenderProgressPatch): Promise<void> {
    const sets = ['updated_at = ?'];
    const values: unknown[] = [this.now()];
    if (patch.progress !== undefined) {
      sets.push('progress = ?');
      values.push(Math.max(0, Math.min(1, patch.progress)));
    }
    if (patch.stage !== undefined) {
      sets.push('stage = ?');
      values.push(patch.stage);
    }
    if (patch.state !== undefined) {
      sets.push('state = ?');
      values.push(patch.state);
    }
    await this.db
      .prepare(
        `UPDATE renders SET ${sets.join(', ')} WHERE id = ? AND state NOT IN ${TERMINAL_SQL}`,
      )
      .bind(...values, id)
      .run();
  }

  async saveVoiceover(
    id: string,
    v: { voicedSpec: unknown; srtKey: string; info: RenderInfo },
  ): Promise<void> {
    await this.db
      .prepare(
        `UPDATE renders SET voiced_spec = ?, srt_key = ?, info = ?, progress = ?, stage = ?, updated_at = ?
         WHERE id = ? AND state NOT IN ${TERMINAL_SQL}`,
      )
      .bind(
        JSON.stringify(v.voicedSpec),
        v.srtKey,
        JSON.stringify(v.info),
        0.1,
        'Đã tạo giọng đọc',
        this.now(),
        id,
      )
      .run();
  }

  async saveBackendHandle(
    id: string,
    handle: Record<string, unknown>,
    extra: {
      lambdaRenderId?: string | null;
      lambdaBucket?: string | null;
      mp4Key: string;
      voicedSpec?: unknown;
    },
  ): Promise<void> {
    const t = this.now();
    await this.db
      .prepare(
        `UPDATE renders SET backend_handle = ?, lambda_render_id = ?, lambda_bucket = ?, mp4_key = ?,
           voiced_spec = COALESCE(voiced_spec, ?), state = 'rendering', progress = MAX(progress, 0.12),
           stage = 'Đang dựng video', started_at = COALESCE(started_at, ?), updated_at = ?
         WHERE id = ? AND state NOT IN ${TERMINAL_SQL}`,
      )
      .bind(
        JSON.stringify(handle),
        extra.lambdaRenderId ?? null,
        extra.lambdaBucket ?? null,
        extra.mp4Key,
        extra.voicedSpec === undefined ? null : JSON.stringify(extra.voicedSpec),
        t,
        t,
        id,
      )
      .run();
  }

  async markDone(id: string, info: RenderInfo): Promise<void> {
    const t = this.now();
    await this.db
      .prepare(
        `UPDATE renders SET state = 'done', progress = 1, stage = 'Hoàn thành', info = ?, finished_at = ?, updated_at = ?
         WHERE id = ? AND state NOT IN ${TERMINAL_SQL}`,
      )
      .bind(JSON.stringify(info), t, t, id)
      .run();
  }

  async markFailed(id: string, code: string, message: string): Promise<void> {
    const t = this.now();
    await this.db
      .prepare(
        `UPDATE renders SET state = 'failed', stage = 'Lỗi', error_code = ?, error = ?, finished_at = ?, updated_at = ?
         WHERE id = ? AND state NOT IN ${TERMINAL_SQL}`,
      )
      .bind(code, message.slice(0, 2000), t, t, id)
      .run();
  }

  async markCancelled(id: string): Promise<void> {
    const t = this.now();
    await this.db
      .prepare(
        `UPDATE renders SET state = 'cancelled', stage = 'Đã huỷ', finished_at = ?, updated_at = ?
         WHERE id = ? AND state NOT IN ${TERMINAL_SQL}`,
      )
      .bind(t, t, id)
      .run();
  }

  /** Flags a cancel; returns the render as it is afterwards (null when not found). */
  async requestCancel(id: string): Promise<Render | null> {
    await this.db
      .prepare(
        `UPDATE renders SET cancel_requested = 1, updated_at = ? WHERE id = ? AND state NOT IN ${TERMINAL_SQL}`,
      )
      .bind(this.now(), id)
      .run();
    return this.getRender(id);
  }
}
