import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { assertSlug, resolveInside, toRelative } from './safe-path.js';

/** Suffix counter for temp files of `writeJson` (unique within this process). */
let tmpCounter = 0;
/** Pending write per absolute path, so writes of one file never overlap. */
const writeChains = new Map<string, Promise<void>>();

async function writeJsonNow(abs: string, data: unknown): Promise<void> {
  await mkdir(dirname(abs), { recursive: true });
  const tmp = `${abs}.${process.pid}.${(tmpCounter = (tmpCounter + 1) % 1e9)}.tmp`;
  await writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  // Windows: a reader (or antivirus) holding the target briefly makes rename fail with EPERM/EBUSY.
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(tmp, abs);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 5 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) {
        await rm(tmp, { force: true });
        throw error;
      }
      await new Promise((r) => setTimeout(r, 20 * 2 ** attempt));
    }
  }
}

export const WORKSPACE_ENV = 'GEOVIDEO_WORKSPACE';

export interface ProjectMeta {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  /** Where the spec came from: build_spec_from_brief, update_spec, render_video, ... */
  source?: string;
}

export interface ProjectSummary extends ProjectMeta {
  hasSpec: boolean;
  hasBrief: boolean;
  path: string;
}

/**
 * The ONE directory the server writes to:
 *
 *   <root>/projects/<id>/{project.json, spec.json, brief.json, draft.json, assets/}
 *   <root>/projects/<id>/renders/<jobId>/{<name>.mp4, <name>.srt, <name>-720p.mp4, spec.json}
 *   <root>/jobs/<jobId>.json            job records (survive a server restart)
 *   <root>/cache/voiceover/             generated voice-over clips (content-hashed)
 */
export class Workspace {
  readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  get projectsDir(): string {
    return join(this.root, 'projects');
  }
  get jobsDir(): string {
    return join(this.root, 'jobs');
  }
  get voiceoverCacheDir(): string {
    return join(this.root, 'cache', 'voiceover');
  }

  async init(): Promise<void> {
    await mkdir(this.projectsDir, { recursive: true });
    await mkdir(this.jobsDir, { recursive: true });
    await mkdir(this.voiceoverCacheDir, { recursive: true });
  }

  projectDir(id: string): string {
    assertSlug(id);
    return join(this.projectsDir, id);
  }

  /** Resolves a model-supplied path (relative to the workspace root) and keeps it inside. */
  resolve(input: string, what?: string): Promise<string> {
    return resolveInside(this.root, input, what);
  }

  rel(abs: string): string {
    return toRelative(this.root, abs);
  }

  async readJson<T = unknown>(abs: string): Promise<T> {
    const text = await readFile(abs, 'utf8');
    return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as T;
  }

  /** Atomic-ish write: temp file then rename. Creates parent directories. */
  async writeJson(abs: string, data: unknown): Promise<void> {
    // Writes of the same file are serialized (job progress updates arrive back to back); on Windows
    // two renames racing onto one target fail with EPERM / ENOENT.
    const key = resolve(abs);
    const previous = writeChains.get(key) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(() => writeJsonNow(abs, data));
    writeChains.set(key, next);
    try {
      await next;
    } finally {
      if (writeChains.get(key) === next) writeChains.delete(key);
    }
  }

  async exists(abs: string): Promise<boolean> {
    return stat(abs).then(
      () => true,
      () => false,
    );
  }

  /** Reads project.json (creating a minimal one for folders that only hold a spec). */
  async readProjectMeta(id: string): Promise<ProjectMeta | null> {
    const dir = this.projectDir(id);
    if (!(await this.exists(dir))) return null;
    try {
      return await this.readJson<ProjectMeta>(join(dir, 'project.json'));
    } catch {
      const s = await stat(dir);
      return {
        id,
        title: id,
        createdAt: s.birthtime.toISOString(),
        updatedAt: s.mtime.toISOString(),
      };
    }
  }

  /** Writes spec.json (+ optional brief / draft) and updates project.json. Returns spec path. */
  async saveProject(input: {
    id: string;
    title: string;
    spec: unknown;
    brief?: unknown;
    draft?: unknown;
    source: string;
  }): Promise<{ specPath: string; meta: ProjectMeta }> {
    const dir = this.projectDir(input.id);
    const prev = await this.readProjectMeta(input.id);
    const now = new Date().toISOString();
    const meta: ProjectMeta = {
      id: input.id,
      title: input.title,
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
      source: input.source,
    };
    await mkdir(join(dir, 'assets'), { recursive: true });
    await this.writeJson(join(dir, 'spec.json'), input.spec);
    if (input.brief !== undefined) await this.writeJson(join(dir, 'brief.json'), input.brief);
    if (input.draft !== undefined) await this.writeJson(join(dir, 'draft.json'), input.draft);
    await this.writeJson(join(dir, 'project.json'), meta);
    return { specPath: join(dir, 'spec.json'), meta };
  }

  async listProjects(): Promise<ProjectSummary[]> {
    const names = await readdir(this.projectsDir).catch(() => [] as string[]);
    const out: ProjectSummary[] = [];
    for (const name of names) {
      try {
        assertSlug(name);
      } catch {
        continue; // a folder the user created by hand with a non-slug name: not addressable
      }
      const meta = await this.readProjectMeta(name);
      if (!meta) continue;
      const dir = this.projectDir(name);
      out.push({
        ...meta,
        hasSpec: await this.exists(join(dir, 'spec.json')),
        hasBrief: await this.exists(join(dir, 'brief.json')),
        path: this.rel(dir),
      });
    }
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  /** Project asset folder: where the user drops photos / logo / floorplans / music. */
  assetsDir(id: string): string {
    return join(this.projectDir(id), 'assets');
  }
}
