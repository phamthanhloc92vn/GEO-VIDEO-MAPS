import { join } from 'node:path';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { FPTAI_KEY_HINT, hasFptAiKey } from '@geovideo/voiceover';
import type { VideoSpec } from '@geovideo/scene-spec';
import { prepareSpecAssets } from './assets.js';
import type { RenderJobRequest, ServerContext, VoiceChoice } from './context.js';
import { getVoiceStatus } from './guide.js';
import type { JobView } from './jobs.js';
import { guarded, ok } from './result.js';
import { assertFileStem, assertSlug } from './safe-path.js';
import {
  loadValidSpec,
  overviewOf,
  projectIdFor,
  resolveFrame,
  scenesAt,
  specInputShape,
} from './spec-input.js';

/** preview720 renders the whole video at 720p (short edge); full keeps the spec's own resolution. */
export function applyQuality(spec: VideoSpec, quality: 'preview720' | 'full'): VideoSpec {
  return quality === 'preview720' ? { ...spec, meta: { ...spec.meta, resolution: '720p' } } : spec;
}

export function hasNarration(spec: VideoSpec): boolean {
  return spec.scenes.some((s) => (s.narration ?? '').trim() !== '');
}

const MB = 1024 * 1024;
const fmtMb = (bytes: number): string => `${(bytes / MB).toFixed(1)} MB`;

function describeJob(job: JobView): string {
  switch (job.state) {
    case 'queued':
      return `Job ${job.id} đang chờ (vị trí ${job.queuePosition} trong hàng đợi).`;
    case 'bundling':
    case 'rendering':
    case 'encoding':
      return (
        `Job ${job.id}: ${job.state} ${Math.round(job.progressPct)}%` +
        (job.etaSec !== null ? `, còn khoảng ${job.etaSec}s` : '') +
        (job.message ? ` (${job.message})` : '') +
        '.'
      );
    case 'done':
      return (
        `Job ${job.id} XONG: ${job.outputs?.mp4 ?? '?'} ` +
        `(${job.width}x${job.height}, ${job.durationSec?.toFixed(1)}s, ${fmtMb(job.sizeBytes ?? 0)}).`
      );
    case 'failed':
      return `Job ${job.id} LỖI: ${job.error}`;
    case 'cancelled':
      return `Job ${job.id} đã huỷ.`;
  }
}

/** JobView + absolute output paths (what the user opens in Explorer). */
export function jobData(ctx: ServerContext, job: JobView): Record<string, unknown> {
  const ws = ctx.deps.workspace;
  const absolute = job.outputs
    ? Object.fromEntries(
        Object.entries(job.outputs)
          .filter(([, v]) => typeof v === 'string')
          .map(([k, v]) => [k, join(ws.root, v as string).replace(/\\/g, '/')]),
      )
    : null;
  return { ...job, outputsAbsolute: absolute, workspace: ws.root };
}

export function registerRenderTools(server: McpServer, ctx: ServerContext): void {
  const { deps, log } = ctx;

  server.registerTool(
    'preview_frame',
    {
      title: 'Xem trước một khung hình',
      description:
        'Renders ONE frame of the video and returns it as an image so you can SEE the result (layout, text, map, ' +
        'pins, routes). Choose the moment with `atSec` (seconds from the start) OR `sceneId` + `fraction` (0..1 ' +
        'inside that scene, default 0.5 = middle, which avoids transitions). Takes ~10-30 s (headless Chrome + map ' +
        'tiles; needs Internet; the first call also bundles the project, ~20 s). The image is downscaled to ' +
        '<= `width` px (default 1024, max 1280). It shows the spec as written: voice-over timing stretch and ' +
        'subtitles only appear in the real render. Preview several scenes (globe, location, connectivity, amenities, ' +
        'cta) before rendering the video; check Vietnamese text, truncated labels, empty or missing photos.',
      inputSchema: {
        ...specInputShape,
        atSec: z
          .number()
          .min(0)
          .optional()
          .describe('Time in seconds from the start of the video.'),
        sceneId: z
          .string()
          .optional()
          .describe('Scene id (see validate_spec timeline), e.g. "connectivity".'),
        fraction: z
          .number()
          .min(0)
          .max(1)
          .optional()
          .describe('Position inside the scene, 0..1 (default 0.5).'),
        width: z
          .number()
          .int()
          .min(320)
          .max(1280)
          .optional()
          .describe('Max image width in px (default 1024).'),
        format: z
          .enum(['jpeg', 'png'])
          .optional()
          .describe('jpeg (default, small) or png (sharper text, ~3x bigger).'),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    },
    guarded(async ({ atSec, sceneId, fraction, width, format, ...args }) => {
      const loaded = await loadValidSpec(deps.workspace, args);
      const { frame, timeSec } = resolveFrame(loaded.spec, { atSec, sceneId, fraction });
      const prepared = await prepareSpecAssets(loaded.spec, {
        workspace: deps.workspace,
        studioPublicDir: deps.studioPublicDir,
      });
      if (prepared.issues.length) {
        throw new Error(
          `Tài nguyên không dùng được:\n${prepared.issues.map((m) => `  - ${m}`).join('\n')}`,
        );
      }
      const response = await ctx.stillLock(() =>
        deps.renderStill({
          spec: prepared.spec,
          frame,
          maxWidth: width ?? 1024,
          format: format ?? 'jpeg',
          publicFiles: prepared.publicFiles,
        }),
      );
      const active = scenesAt(loaded.spec, response.timeSec);
      const data = {
        frame: response.frame,
        timeSec: response.timeSec,
        activeScenes: active,
        width: response.width,
        height: response.height,
        mimeType: response.mimeType,
        bytes: response.data.byteLength,
        elapsedMs: response.elapsedMs,
        requested: { frame, timeSec },
      };
      return ok(
        `Khung hình ${response.frame} (${response.timeSec}s, scene ${active.join(' + ') || '?'}): ${response.width}x${response.height}, ${Math.round(response.data.byteLength / 1024)} KB, ${(response.elapsedMs / 1000).toFixed(1)}s.`,
        data,
        [
          {
            type: 'image',
            data: Buffer.from(response.data).toString('base64'),
            mimeType: response.mimeType,
          },
        ],
      );
    }, log),
  );

  server.registerTool(
    'render_video',
    {
      title: 'Render video MP4 (chạy nền)',
      description:
        'Starts a BACKGROUND render of the video and returns a jobId immediately (a render takes 1-3 minutes; ' +
        'poll get_render_status every ~15-20 s). Jobs run one at a time (FIFO queue). Pass `spec`, `specPath` or ' +
        "`projectId`; an inline `spec` is also saved as the project's spec.json. The spec is validated and its asset " +
        'files checked BEFORE queueing (errors come back at once). `quality`: "preview720" (default; 720p, fastest, ' +
        'for checking) or "full" (spec resolution, usually 1080p, plus an extra 720p copy: use for the final). ' +
        '`voiceover` (default true): Vietnamese voice-over for every scene with narration, scenes are stretched to ' +
        'fit it, subtitles are burned in and an .srt is written. Voice: Piper (free, offline, default) or "fptai" ' +
        '(needs the FPT_AI_API_KEY server env; the narration TEXT is sent to FPT.AI: use only if the user asks). ' +
        'Outputs land in the workspace under projects/<projectId>/renders/<jobId>/.',
      inputSchema: {
        ...specInputShape,
        quality: z.enum(['preview720', 'full']).optional().describe('Default "preview720".'),
        voiceover: z
          .boolean()
          .optional()
          .describe('Default true. false = silent video (music only).'),
        voiceProvider: z
          .enum(['piper', 'fptai'])
          .optional()
          .describe('Overrides audio.voice.provider of the spec.'),
        voice: z
          .string()
          .min(1)
          .optional()
          .describe(
            'Voice id: piper "vi_VN-vais1000-medium"; fptai banmai, lannhi, leminh, myan, thuminh, giahuy, linhsan.',
          ),
        voiceSpeed: z
          .number()
          .int()
          .min(-3)
          .max(3)
          .optional()
          .describe('FPT.AI only: -3 slowest .. 3 fastest, 0 normal.'),
        outputName: z
          .string()
          .optional()
          .describe(
            'File name without extension, e.g. "sakura-final" (letters, digits, . _ - only). Default: the project id.',
          ),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    guarded(
      async ({
        quality: q,
        voiceover: vo,
        voiceProvider,
        voice,
        voiceSpeed,
        outputName,
        ...args
      }) => {
        const quality = q ?? 'preview720';
        const loaded = await loadValidSpec(deps.workspace, args);
        const projectId = projectIdFor(loaded, loaded.spec);
        assertSlug(projectId);
        const stem = outputName ?? (quality === 'full' ? projectId : `${projectId}-720p`);
        assertFileStem(stem);

        const prepared = await prepareSpecAssets(loaded.spec, {
          workspace: deps.workspace,
          studioPublicDir: deps.studioPublicDir,
        });
        if (prepared.issues.length) {
          throw new Error(
            `Không render được vì tài nguyên không dùng được:\n${prepared.issues.map((m) => `  - ${m}`).join('\n')}`,
          );
        }

        const voiceover = (vo ?? true) && hasNarration(loaded.spec);
        const voiceChoice: VoiceChoice = {
          ...(voiceProvider ? { provider: voiceProvider } : {}),
          ...(voice ? { voice } : {}),
          ...(voiceSpeed !== undefined ? { speed: voiceSpeed } : {}),
        };
        const notes: string[] = [];
        if ((vo ?? true) && !voiceover)
          notes.push('Spec không có lời đọc (narration) nào: render không có giọng đọc.');
        if (voiceover) {
          const provider = voiceProvider ?? loaded.spec.audio?.voice?.provider ?? 'piper';
          const env = deps.env ?? process.env;
          if (voiceSpeed !== undefined && provider !== 'fptai') {
            throw new Error(
              'voiceSpeed chỉ dùng cho FPT.AI (voiceProvider "fptai"); Piper dùng audio.voice.lengthScale trong spec.',
            );
          }
          if (provider === 'fptai' && !hasFptAiKey({ env })) throw new Error(FPTAI_KEY_HINT);
          if (provider === 'piper') {
            const status = getVoiceStatus(env).piper;
            if (!status.available) {
              throw new Error(
                `Giọng Piper chưa sẵn sàng: ${status.hint} Hoặc gọi lại với voiceover: false để render không giọng đọc.`,
              );
            }
          }
          if (provider === 'fptai') notes.push('Văn bản lời đọc sẽ được GỬI tới máy chủ FPT.AI.');
        }

        if (loaded.source === 'inline') {
          await deps.workspace.saveProject({
            id: projectId,
            title: loaded.spec.meta.title,
            spec: loaded.raw,
            source: 'render_video',
          });
        }

        const request: RenderJobRequest = {
          spec: applyQuality(prepared.spec, quality),
          publicFiles: prepared.publicFiles,
          projectId,
          outputName: stem,
          quality,
          voiceover,
          voice: voiceChoice,
        };
        const job = ctx.queue.enqueue({ projectId, quality, voiceover, outputName: stem }, request);
        const overview = overviewOf(loaded.spec);
        return ok(
          `Đã đưa vào hàng đợi job ${job.id} (project "${projectId}", ${quality}, ${voiceover ? 'có giọng đọc' : 'không giọng đọc'}). ` +
            `Video ~${overview.totalSec}s (dài hơn nếu giọng đọc kéo dài scene). Gọi get_render_status {jobId:"${job.id}"} mỗi 15-20 giây.`,
          {
            jobId: job.id,
            state: job.state,
            queuePosition: job.queuePosition,
            projectId,
            quality,
            voiceover,
            notes,
            expectedDurationSec: overview.totalSec,
          },
        );
      },
      log,
    ),
  );

  server.registerTool(
    'get_render_status',
    {
      title: 'Trạng thái render',
      description:
        'Status of a render job started with render_video: state (queued | bundling | rendering | encoding | done | ' +
        'failed | cancelled), progress %, ETA seconds, queue position, a message about the current step, warnings ' +
        '(e.g. scenes stretched to fit the voice-over), and when done the output paths (mp4, srt, 720p preview, both ' +
        'workspace-relative and absolute), size, duration and resolution. When failed: the error. Poll every ' +
        '15-20 seconds, not faster. Also works for jobs from earlier server sessions.',
      inputSchema: { jobId: z.string().min(1).describe('The jobId returned by render_video.') },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    guarded(({ jobId }) => {
      const job = ctx.queue.get(jobId);
      return ok(describeJob(job), jobData(ctx, job));
    }, log),
  );

  server.registerTool(
    'cancel_render',
    {
      title: 'Huỷ render',
      description:
        'Cancels a queued render at once, or aborts the running one (it ends as "cancelled"; partial files may remain in its render folder). No effect on finished jobs.',
      inputSchema: { jobId: z.string().min(1) },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    guarded(({ jobId }) => {
      const job = ctx.queue.cancel(jobId);
      return ok(describeJob(job), jobData(ctx, job));
    }, log),
  );
}
