import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  DESTINATION_CATEGORIES,
  DraftSceneSchema,
  ProjectBriefSchema,
  ScriptDraftSchema,
  generateVideoSpec,
} from '@geovideo/ai-script';
import type { ScriptDraft } from '@geovideo/ai-script';
import { pickBest, resolveRoutes } from '@geovideo/geo-services';
import type { PoiCategory } from '@geovideo/geo-services';
import type { LngLat } from '@geovideo/scene-spec';
import { prepareSpecAssets } from './assets.js';
import type { ServerContext } from './context.js';
import { guarded, ok } from './result.js';
import { slugify, assertSlug } from './safe-path.js';
import { loadValidSpec, overviewOf, projectIdFor, specInputShape } from './spec-input.js';

const lngLat = z
  .tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])
  .describe('[longitude, latitude] in degrees (longitude FIRST).');

/**
 * The draft as a model writes it: only `kind` and `durationSec` are required; everything that does
 * not apply to a scene kind may be left out (the strict ScriptDraftSchema wants explicit nulls).
 */
export const LenientDraftSchema = z.object({
  title: z.string().min(1).describe('Video title (Vietnamese).'),
  scenes: z
    .array(
      DraftSceneSchema.partial({
        transition: true,
        narration: true,
        headline: true,
        title: true,
        label: true,
        items: true,
        iconHints: true,
        photoIndexes: true,
        captions: true,
        floorplanIndex: true,
        radiusKm: true,
        destinations: true,
      }),
    )
    .min(1),
});
export type LenientDraft = z.infer<typeof LenientDraftSchema>;

/** Fills defaults so the strict ScriptDraft (explicit nulls) can be built from a lenient one. */
export function toScriptDraft(input: LenientDraft): ScriptDraft {
  return ScriptDraftSchema.parse({
    title: input.title,
    scenes: input.scenes.map((s, i) => ({
      kind: s.kind,
      durationSec: s.durationSec,
      transition: s.transition ?? (i === 0 ? 'none' : 'fade'),
      narration: s.narration ?? '',
      headline: s.headline ?? null,
      title: s.title ?? null,
      label: s.label ?? null,
      items: s.items ?? null,
      iconHints: s.iconHints ?? null,
      photoIndexes: s.photoIndexes ?? null,
      captions: s.captions ?? null,
      floorplanIndex: s.floorplanIndex ?? null,
      radiusKm: s.radiusKm ?? null,
      destinations: s.destinations ?? null,
    })),
  });
}

export function registerGeoTools(server: McpServer, ctx: ServerContext): void {
  const { deps, log } = ctx;

  server.registerTool(
    'geocode',
    {
      title: 'Tra toạ độ địa điểm (Nominatim)',
      description:
        'Looks up a place in Vietnam with OpenStreetMap Nominatim and returns up to 5 candidates ' +
        '({lngLat: [lng, lat], displayName, class, type, importance}). Use it to confirm a project address or a ' +
        'nearby place (metro station, mall, hospital, school) before writing the brief/draft, or to get a brief ' +
        '`location`. `near` + `radiusKm` restrict the search to a box around the project. Rate limited to ~1 ' +
        'request/second and cached (shared by all tools), so a call may take a few seconds. Only the query text ' +
        'and the box leave the machine.',
      inputSchema: {
        query: z
          .string()
          .min(2)
          .describe(
            'Place text, ideally with district and city, e.g. "Ga Metro Bình Thái, Thủ Đức, Thành phố Hồ Chí Minh".',
          ),
        near: lngLat.optional().describe('Restrict results to a box around this point.'),
        radiusKm: z
          .number()
          .min(0.5)
          .max(100)
          .optional()
          .describe('Box half-size in km when `near` is set (default 25).'),
        category: z
          .enum(DESTINATION_CATEGORIES)
          .optional()
          .describe('Prefer results whose OSM type fits this category; marks `bestIndex`.'),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    },
    guarded(async ({ query, near, radiusKm, category }) => {
      const options = {
        ...(near ? { near: near as LngLat } : {}),
        ...(radiusKm !== undefined ? { radiusKm } : {}),
        ...(category ? { category: category as PoiCategory } : {}),
      };
      const candidates = await deps.geocoder.searchAll(query, options);
      const best = pickBest(candidates, options);
      const bestIndex = best ? candidates.indexOf(best) : -1;
      return ok(
        candidates.length
          ? `${candidates.length} kết quả cho "${query}"; tốt nhất: ${best?.displayName ?? '?'}.`
          : `Không tìm thấy "${query}". Thử bỏ số nhà/hẻm, thêm quận và thành phố, hoặc bỏ \`near\`.`,
        { query, candidates, bestIndex },
      );
    }, log),
  );

  server.registerTool(
    'build_spec_from_brief',
    {
      title: 'Dựng VideoSpec từ brief + kịch bản nháp',
      description:
        'Turns YOUR brief and YOUR script draft into a valid, saved VideoSpec. It geocodes the project address ' +
        '(unless brief.location is given) and each connectivity place near the project (Nominatim, ~1 s each), ' +
        'fetches real road routes and travel times (OSRM), then builds the spec deterministically: price, hotline, ' +
        'QR, photos, floorplans and milestones come ONLY from the brief; durations and transitions are adjusted to ' +
        'valid values. No AI key is used. Returns the spec, a summary timeline and `notes` (places dropped because ' +
        'they were not found, adjustments, missing assets) and saves everything as project <projectId> ' +
        '(spec.json, brief.json, draft.json). Takes 10-40 s. Read the notes: if a place was dropped, fix its ' +
        'searchQuery (use the geocode tool) and call again. Draft rules: see get_authoring_guide.',
      inputSchema: {
        brief: ProjectBriefSchema.describe(
          'The project brief (see get_example / geovideo://schema/project-brief).',
        ),
        draft: LenientDraftSchema.describe(
          'The script draft you wrote (see get_example / geovideo://schema/script-draft).',
        ),
        projectId: z
          .string()
          .optional()
          .describe(
            'Slug to save under (a-z, 0-9, "-"). Default: slug of the project name. An existing project is overwritten.',
          ),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    guarded(async ({ brief, draft, projectId }) => {
      const id = projectId ?? slugify(brief.name);
      assertSlug(id);
      const scriptDraft = toScriptDraft(draft);
      const logs: string[] = [];
      const result = await generateVideoSpec(brief, {
        draft: scriptDraft,
        geocoder: deps.geocoder,
        fetch: deps.fetch,
        log: (m) => {
          logs.push(m);
          log(m);
        },
      });
      const assets = await prepareSpecAssets(result.spec, {
        workspace: deps.workspace,
        studioPublicDir: deps.studioPublicDir,
      });
      const dropped = result.destinations.filter((d) => !d.lngLat).map((d) => d.name);
      const notes = [
        ...result.warnings,
        ...dropped
          .filter((name) => !result.warnings.some((w) => w.includes(`"${name}"`)))
          .map((name) => `Bỏ tiện ích "${name}": không tìm thấy toạ độ.`),
        ...result.destinations
          .filter((d) => d.lngLat && !d.hasRoute)
          .map((d) => `"${d.name}": không lấy được đường đi, scene sẽ vẽ cung cong.`),
        ...assets.issues.map((m) => `Tài nguyên: ${m} (sửa trước khi render).`),
      ];
      const saved = await deps.workspace.saveProject({
        id,
        title: result.spec.meta.title,
        spec: result.input,
        brief,
        draft: scriptDraft,
        source: 'build_spec_from_brief',
      });
      const overview = overviewOf(result.spec);
      return ok(
        `Đã dựng VideoSpec "${result.spec.meta.title}": ${overview.sceneCount} scene, ${overview.totalSec}s, lưu ở project "${id}".` +
          (notes.length ? ` Có ${notes.length} ghi chú, hãy đọc.` : ''),
        {
          projectId: id,
          specPath: deps.workspace.rel(saved.specPath),
          assetsDir: deps.workspace.rel(deps.workspace.assetsDir(id)),
          notes,
          project: result.project,
          destinations: result.destinations,
          timeline: overview,
          spec: result.input,
        },
      );
    }, log),
  );

  server.registerTool(
    'resolve_routes',
    {
      title: 'Lấy đường đi thật (OSRM)',
      description:
        'Fills the missing `route` (road geometry) of every connectivity destination of a spec with the public OSRM ' +
        'server, and sets `travelMinutes` where it is missing. Only coordinates leave the machine. Destinations that ' +
        'already have a route are kept; failures leave an arc and are reported as warnings. build_spec_from_brief ' +
        'already does this; use this tool after you add or move destinations by hand. With `projectId` or `specPath` ' +
        'the result is saved back to that file (unless save is false).',
      inputSchema: {
        ...specInputShape,
        save: z
          .boolean()
          .optional()
          .describe(
            'Write the result back to the project / file (default true when projectId or specPath is used).',
          ),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    guarded(async ({ save, ...args }) => {
      const loaded = await loadValidSpec(deps.workspace, args);
      const result = await resolveRoutes(loaded.spec, { fetch: deps.fetch });
      const minutesByKey = new Map(
        result.details.map((d) => [`${d.sceneId}#${d.destinationIndex}`, d.travelMinutes]),
      );
      const scenes = result.spec.scenes.map((scene) =>
        scene.type === 'connectivity'
          ? {
              ...scene,
              destinations: scene.destinations.map((dest, i) => {
                const minutes = minutesByKey.get(`${scene.id}#${i}`);
                return dest.travelMinutes === undefined && minutes !== undefined
                  ? { ...dest, travelMinutes: minutes }
                  : dest;
              }),
            }
          : scene,
      );
      const spec = { ...result.spec, scenes };
      let savedTo: string | null = null;
      const wantSave = save ?? loaded.source !== 'inline';
      if (wantSave && loaded.source !== 'inline' && loaded.path) {
        await deps.workspace.writeJson(await deps.workspace.resolve(loaded.path), spec);
        savedTo = loaded.path;
      } else if (wantSave && loaded.projectId) {
        const saved = await deps.workspace.saveProject({
          id: loaded.projectId,
          title: spec.meta.title,
          spec,
          source: 'resolve_routes',
        });
        savedTo = deps.workspace.rel(saved.specPath);
      }
      return ok(
        `Đường đi: ${result.resolved} mới lấy, ${result.skipped} đã có, ${result.warnings.length} lỗi.` +
          (savedTo ? ` Đã lưu vào ${savedTo}.` : ''),
        {
          resolved: result.resolved,
          skipped: result.skipped,
          warnings: result.warnings,
          details: result.details,
          savedTo,
          projectId: loaded.projectId ?? projectIdFor(loaded, loaded.spec),
          spec,
        },
      );
    }, log),
  );
}
