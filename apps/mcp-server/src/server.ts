import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { JobQueue } from './jobs.js';
import type { Job } from './jobs.js';
import type { RenderJobRequest, ServerContext, ServerDeps } from './context.js';
import { registerResources } from './resources.js';
import { registerAuthoringTools } from './tools-authoring.js';
import { registerGeoTools } from './tools-geo.js';
import { registerProjectTools } from './tools-projects.js';
import { registerRenderTools } from './tools-render.js';

export const SERVER_NAME = 'geovideo';

export const SERVER_INSTRUCTIONS =
  'GeoVideo builds Vietnamese real-estate marketing videos (globe zoom, project location, nearby places with ' +
  'real routes, amenities, photos, floorplan, timeline, call to action) with voice-over and subtitles. YOU write ' +
  'the script; this server validates, geocodes, previews and renders. Start with get_authoring_guide, then ' +
  'get_example. Workflow: write a brief and a draft -> build_spec_from_brief -> preview_frame (look at the ' +
  'images!) -> update_spec -> render_video -> poll get_render_status. Never invent prices, hotlines, areas or ' +
  'legal claims: use only facts the user gave. Files live in the workspace; the user puts photos in ' +
  'projects/<id>/assets/.';

export interface GeoVideoServer {
  server: McpServer;
  queue: JobQueue<RenderJobRequest>;
  ctx: ServerContext;
}

/** A tiny async mutex (FIFO). */
function createLock(): <T>(fn: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(fn: () => Promise<T>): Promise<T> => {
    const run = tail.then(fn, fn);
    tail = run.catch(() => undefined);
    return run;
  };
}

/** Builds the MCP server (no transport connected): tools, resources, prompt, render queue. */
export async function createGeoVideoServer(deps: ServerDeps): Promise<GeoVideoServer> {
  await deps.workspace.init();
  const log = deps.log ?? (() => {});
  const queue = new JobQueue<RenderJobRequest>({
    runner: deps.runRender,
    log,
    store: {
      save: (job) => deps.workspace.writeJson(`${deps.workspace.jobsDir}/${job.id}.json`, job),
    },
  });
  queue.restore(await loadSavedJobs(deps));

  const ctx: ServerContext = { deps, queue, log, stillLock: createLock() };
  const server = new McpServer(
    { name: SERVER_NAME, version: deps.version ?? '0.1.0' },
    { instructions: SERVER_INSTRUCTIONS },
  );
  registerAuthoringTools(server, ctx);
  registerGeoTools(server, ctx);
  registerRenderTools(server, ctx);
  registerProjectTools(server, ctx);
  registerResources(server, ctx);
  return { server, queue, ctx };
}

async function loadSavedJobs(deps: ServerDeps): Promise<Job[]> {
  const { readdir } = await import('node:fs/promises');
  const names = await readdir(deps.workspace.jobsDir).catch(() => [] as string[]);
  const jobs: Job[] = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    try {
      const job = await deps.workspace.readJson<Job>(`${deps.workspace.jobsDir}/${name}`);
      if (job && typeof job.id === 'string' && typeof job.state === 'string') jobs.push(job);
    } catch {
      // a half-written or foreign file: ignore
    }
  }
  return jobs;
}
