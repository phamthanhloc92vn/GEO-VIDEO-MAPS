import { readdir } from 'node:fs/promises';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { parseVideoSpec } from '@geovideo/scene-spec';
import type { ServerContext } from './context.js';
import { applyPatch } from './patch.js';
import { jobData } from './tools-render.js';
import { guarded, ok } from './result.js';
import { assertSlug } from './safe-path.js';
import { overviewOf } from './spec-input.js';

const patchOp = z.object({
  op: z.enum(['add', 'replace', 'remove']),
  path: z
    .string()
    .describe(
      'JSON Pointer, e.g. "/scenes/2/durationSec", "/scenes/2/narration", "/scenes/-" (append).',
    ),
  value: z.unknown().optional().describe('New value (not for remove).'),
});

export function registerProjectTools(server: McpServer, ctx: ServerContext): void {
  const { deps, log } = ctx;
  const ws = deps.workspace;

  server.registerTool(
    'list_projects',
    {
      title: 'Danh sách project',
      description:
        'Lists the projects saved in the workspace (newest first): id, title, whether it has a spec / brief, last ' +
        'update, and how many renders it has (with the latest state). Use get_project for details.',
      inputSchema: {},
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    guarded(async () => {
      const projects = await ws.listProjects();
      const jobs = ctx.queue.list();
      const rows = projects.map((p) => {
        const mine = jobs.filter((j) => j.projectId === p.id);
        return {
          ...p,
          renders: mine.length,
          latestRender: mine[0]
            ? { jobId: mine[0].id, state: mine[0].state, mp4: mine[0].outputs?.mp4 ?? null }
            : null,
        };
      });
      return ok(`${rows.length} project trong workspace ${ws.root}.`, {
        workspace: ws.root,
        projects: rows,
      });
    }, log),
  );

  server.registerTool(
    'get_project',
    {
      title: 'Chi tiết project',
      description:
        'Details of a saved project: files (spec.json, brief.json, draft.json), the asset folder where the user can ' +
        'drop photos / logo / floorplans / music (reference them in the spec as "projects/<id>/assets/<file>"), ' +
        'the spec timeline overview, and every render job with its state and output paths. `includeSpec` returns the ' +
        'full spec JSON, `includeBrief` the brief.',
      inputSchema: {
        projectId: z.string().min(1),
        includeSpec: z.boolean().optional(),
        includeBrief: z.boolean().optional(),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    guarded(async ({ projectId, includeSpec, includeBrief }) => {
      assertSlug(projectId);
      const meta = await ws.readProjectMeta(projectId);
      if (!meta)
        throw new Error(`Không có project "${projectId}". Dùng list_projects để xem các project.`);
      const dir = ws.projectDir(projectId);
      const specFile = `${dir}/spec.json`;
      let overview: unknown = null;
      let spec: unknown;
      let specIssues: unknown = null;
      if (await ws.exists(specFile)) {
        spec = await ws.readJson(specFile);
        const parsed = parseVideoSpec(spec);
        if (parsed.success) overview = overviewOf(parsed.data);
        else specIssues = parsed.errors;
      }
      const assets = (await readdir(ws.assetsDir(projectId)).catch(() => [] as string[])).sort();
      const brief =
        includeBrief && (await ws.exists(`${dir}/brief.json`))
          ? await ws.readJson(`${dir}/brief.json`)
          : undefined;
      const renders = ctx.queue
        .list()
        .filter((j) => j.projectId === projectId)
        .map((j) => jobData(ctx, j));
      return ok(
        `Project "${projectId}" (${meta.title}): ${overview ? 'có spec hợp lệ' : spec ? 'spec KHÔNG hợp lệ' : 'chưa có spec'}, ${renders.length} lần render, ${assets.length} file trong assets.`,
        {
          project: meta,
          path: ws.rel(dir),
          specPath: spec ? ws.rel(specFile) : null,
          assetsDir: ws.rel(ws.assetsDir(projectId)),
          assets,
          overview,
          specIssues,
          renders,
          ...(includeSpec && spec ? { spec } : {}),
          ...(brief !== undefined ? { brief } : {}),
        },
      );
    }, log),
  );

  server.registerTool(
    'update_spec',
    {
      title: 'Sửa VideoSpec của project',
      description:
        'Edits and saves the spec of a project WITHOUT resending all of it: `patch` is a list of JSON Patch ' +
        'operations (add / replace / remove with JSON Pointer paths, e.g. {"op":"replace","path":"/scenes/1/durationSec",' +
        '"value":9}, {"op":"replace","path":"/scenes/3/narration","value":"..."}). Or pass a whole new `spec`. The ' +
        'result is validated first: if it is invalid nothing is saved and the issues (with paths) are returned. ' +
        'Typical loop: update_spec -> preview_frame -> update_spec ... -> render_video {projectId}. `dryRun` only validates.',
      inputSchema: {
        projectId: z.string().min(1),
        patch: z.array(patchOp).min(1).optional(),
        spec: z
          .union([z.record(z.string(), z.unknown()), z.string()])
          .optional()
          .describe('Replace the whole spec (JSON object or text).'),
        dryRun: z.boolean().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    guarded(async ({ projectId, patch, spec, dryRun }) => {
      assertSlug(projectId);
      if ((patch === undefined) === (spec === undefined)) {
        throw new Error('Truyền đúng MỘT trong `patch` hoặc `spec`.');
      }
      const meta = await ws.readProjectMeta(projectId);
      if (!meta)
        throw new Error(
          `Không có project "${projectId}". Dùng build_spec_from_brief hoặc render_video {spec, projectId} để tạo.`,
        );
      const file = `${ws.projectDir(projectId)}/spec.json`;
      let next: unknown;
      if (patch) {
        next = applyPatch(await ws.readJson(file), patch);
      } else {
        next = typeof spec === 'string' ? JSON.parse(spec) : spec;
      }
      const parsed = parseVideoSpec(next);
      if (!parsed.success) {
        return ok(`Spec sau khi sửa KHÔNG hợp lệ (${parsed.errors.length} lỗi): chưa lưu gì.`, {
          valid: false,
          saved: false,
          issues: parsed.errors,
        });
      }
      const overview = overviewOf(parsed.data);
      if (!dryRun) {
        await ws.saveProject({
          id: projectId,
          title: parsed.data.meta.title,
          spec: next,
          source: 'update_spec',
        });
      }
      return ok(
        `${dryRun ? 'Hợp lệ (dryRun, chưa lưu)' : 'Đã lưu'}: ${overview.sceneCount} scene, ${overview.totalSec}s.`,
        { valid: true, saved: !dryRun, timeline: overview, warnings: overview.warnings },
      );
    }, log),
  );
}
