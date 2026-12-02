import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { parseVideoSpec } from '@geovideo/scene-spec';
import { prepareSpecAssets } from './assets.js';
import type { ServerContext } from './context.js';
import { buildAuthoringGuide, getVoiceStatus, loadExamples } from './guide.js';
import { guarded, ok } from './result.js';
import { loadSpecInput, overviewOf, specInputShape } from './spec-input.js';
import { ICON_NAMES, SCENE_KINDS } from '@geovideo/ai-script';

export function registerAuthoringTools(server: McpServer, ctx: ServerContext): void {
  const { deps, log } = ctx;

  server.registerTool(
    'get_authoring_guide',
    {
      title: 'Hướng dẫn viết kịch bản video',
      description:
        'READ THIS FIRST when asked to make a real-estate marketing video. Returns the full authoring guide: the ' +
        'workflow (brief -> draft -> build_spec_from_brief -> preview_frame -> render_video), the scene types and what ' +
        'each shows, the narrative arc, timing and transition rules, Vietnamese narration style (<= 2.5 words/second, ' +
        'no invented facts), allowed icon names, voice options (Piper free/offline default, FPT.AI optional), aspect ' +
        'ratios and quality levels. Also reports which voices are usable right now on this machine.',
      inputSchema: {},
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    guarded(() => {
      const voices = getVoiceStatus(deps.env ?? process.env);
      const guide = buildAuthoringGuide();
      return ok(
        `Hướng dẫn viết kịch bản (${guide.length} ký tự). Piper: ${voices.piper.available ? 'sẵn sàng' : 'CHƯA cài (chạy npm run setup:piper)'}; FPT.AI: ${voices.fptai.available ? 'có API key' : 'không có API key'}.`,
        {
          guide,
          sceneKinds: [...SCENE_KINDS],
          iconNames: [...ICON_NAMES],
          aspectRatios: ['16:9', '9:16', '1:1'],
          qualities: ['preview720', 'full'],
          voices,
        },
      );
    }, log),
  );

  server.registerTool(
    'get_example',
    {
      title: 'Ví dụ VideoSpec / brief / draft',
      description:
        'Returns a complete working example (fictional project "Sakura Riverside", Thu Duc, HCMC): the VideoSpec the ' +
        'renderer reads, the brief a salesperson would give, and the script draft you would write for it. Use them as ' +
        'templates for the exact JSON shape. `parts` limits what is returned (the spec is large because it contains ' +
        'baked road routes).',
      inputSchema: {
        parts: z
          .array(z.enum(['spec', 'brief', 'draft']))
          .optional()
          .describe('Which examples to return. Default: all three.'),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    guarded(async ({ parts }) => {
      const all = await loadExamples();
      const want = new Set(parts ?? ['spec', 'brief', 'draft']);
      const data: Record<string, unknown> = {};
      if (want.has('brief')) data['brief'] = all.brief;
      if (want.has('draft')) data['draft'] = all.draft;
      if (want.has('spec')) data['spec'] = all.spec;
      return ok(`Ví dụ: ${[...want].join(', ')}.`, {
        ...data,
        schemas: {
          brief: 'geovideo://schema/project-brief',
          draft: 'geovideo://schema/script-draft',
          spec: 'geovideo://schema/video-spec',
        },
      });
    }, log),
  );

  server.registerTool(
    'validate_spec',
    {
      title: 'Kiểm tra VideoSpec',
      description:
        'Validates a VideoSpec (schema + cross-field rules: unique ids, asset references, transition lengths, ...). ' +
        'Pass `spec` (JSON), `specPath` (file in the workspace) or `projectId`. Returns valid true/false with every ' +
        'issue as {path, message} (e.g. "scenes.2.destinations.0.location"), the computed timeline (start/end of ' +
        'each scene, total duration), narration-length warnings, and asset problems (missing files, forbidden ' +
        'file: URLs or paths outside the workspace). Cheap and offline: call it after every edit.',
      inputSchema: specInputShape,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    guarded(async (args) => {
      const loaded = await loadSpecInput(deps.workspace, args);
      const parsed = parseVideoSpec(loaded.raw);
      if (!parsed.success) {
        return ok(`VideoSpec KHÔNG hợp lệ: ${parsed.errors.length} lỗi.`, {
          valid: false,
          issues: parsed.errors,
        });
      }
      const overview = overviewOf(parsed.data);
      const assets = await prepareSpecAssets(parsed.data, {
        workspace: deps.workspace,
        studioPublicDir: deps.studioPublicDir,
      });
      return ok(
        `VideoSpec hợp lệ: ${overview.sceneCount} scene, ${overview.totalSec}s, ${overview.aspectRatio} ${overview.resolution}.` +
          (assets.issues.length
            ? ` ${assets.issues.length} vấn đề về tài nguyên (render sẽ bị từ chối).`
            : '') +
          (overview.warnings.length ? ` ${overview.warnings.length} cảnh báo lời đọc.` : ''),
        {
          valid: true,
          issues: [],
          assetIssues: assets.issues,
          warnings: overview.warnings,
          timeline: overview,
        },
      );
    }, log),
  );
}
