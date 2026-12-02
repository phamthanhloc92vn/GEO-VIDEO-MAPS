#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import Anthropic from '@anthropic-ai/sdk';
import { parseProjectBrief } from './brief.js';
import { DEFAULT_MODEL } from './claude.js';
import { ScriptDraftSchema } from './draft.js';
import type { ScriptDraft } from './draft.js';
import {
  AiScriptError,
  BriefError,
  EXIT_API_ERROR,
  EXIT_INVALID_INPUT,
  EXIT_OK,
} from './errors.js';
import { VoiceoverError, parseVoiceFlags } from '@geovideo/voiceover';
import type { VoiceOverride } from '@geovideo/voiceover';
import { generateVideoSpec } from './generate.js';
import { voiceoverEnabled } from './voiceover-flag.js';
import { formatSummary } from './summary.js';

export const USAGE = `Usage: npm run generate -w @geovideo/ai-script -- --brief <brief.json> --out <spec.json> [options]

Writes a VideoSpec from a short project brief: Claude drafts the script, the project and nearby
places are geocoded (OpenStreetMap Nominatim) and real road routes come from OSRM.

Options:
  --brief <file>      Project brief JSON (see packages/ai-script/examples/brief-sakura.json)  [required]
  --out <file>        Where to write the VideoSpec JSON                                       [required]
  --model <id>        Claude model (default ${DEFAULT_MODEL})
  --draft <file>      Use this script draft instead of calling Claude (offline; no API key)
  --render <file.mp4> Also render the spec to MP4 with @geovideo/render-worker; with voice-over of
                      every scene narration + subtitles + <file>.srt (default ON, needs
                      "npm run setup:piper" once)
  --voice-provider <id>  With --render: piper (default, free, offline) or fptai (a more professional
                      voice; needs env FPT_AI_API_KEY; narration text is sent to FPT.AI servers)
  --voice <id>        Voice id (fptai: banmai (default), lannhi, leminh, myan, thuminh, giahuy, linhsan)
  --voice-speed <n>   FPT.AI speed, integer -3..3 (0 = normal; negatives:
                      --voice-speed=-1)
  --no-voiceover      With --render: skip the voice-over and subtitles (silent narration)
  --verbose, -v       Print requests, token usage (input/output/cache) and warnings
  --help, -h          This help

Credentials: set ANTHROPIC_API_KEY in your environment (never in files or commits).
Exit codes: 0 ok, 1 invalid brief/spec, 2 missing or rejected credentials, 3 API error or refusal.`;

async function readJson(path: string, what: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(resolve(path), 'utf8');
  } catch (error) {
    throw new AiScriptErrorInput(`Không đọc được ${what} "${path}": ${(error as Error).message}`);
  }
  try {
    return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch (error) {
    throw new AiScriptErrorInput(
      `${what} "${path}" không phải JSON hợp lệ: ${(error as Error).message}`,
    );
  }
}

class AiScriptErrorInput extends AiScriptError {
  override readonly exitCode = EXIT_INVALID_INPUT;
}

async function main(argv: string[]): Promise<number> {
  let values: {
    brief?: string;
    out?: string;
    model?: string;
    draft?: string;
    render?: string;
    'no-voiceover'?: boolean;
    'voice-provider'?: string;
    voice?: string;
    'voice-speed'?: string;
    verbose?: boolean;
    help?: boolean;
  };
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        brief: { type: 'string' },
        out: { type: 'string' },
        model: { type: 'string' },
        draft: { type: 'string' },
        render: { type: 'string' },
        'no-voiceover': { type: 'boolean' },
        'voice-provider': { type: 'string' },
        voice: { type: 'string' },
        'voice-speed': { type: 'string' },
        verbose: { type: 'boolean', short: 'v' },
        help: { type: 'boolean', short: 'h' },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    console.error(`Lỗi: ${(error as Error).message}\n\n${USAGE}`);
    return EXIT_INVALID_INPUT;
  }
  if (values.help) {
    console.log(USAGE);
    return EXIT_OK;
  }
  let voiceOverride: VoiceOverride;
  try {
    voiceOverride = parseVoiceFlags({
      provider: values['voice-provider'],
      voice: values.voice,
      speed: values['voice-speed'],
    });
    if (Object.keys(voiceOverride).length > 0 && !values.render) {
      throw new Error('--voice-provider / --voice / --voice-speed chỉ dùng cùng --render');
    }
    if (Object.keys(voiceOverride).length > 0 && values['no-voiceover']) {
      throw new Error(
        '--voice-provider / --voice / --voice-speed không dùng được cùng --no-voiceover',
      );
    }
  } catch (error) {
    console.error(`Lỗi: ${(error as Error).message}

${USAGE}`);
    return EXIT_INVALID_INPUT;
  }
  if (!values.brief || !values.out) {
    console.error(`Lỗi: cần --brief và --out\n\n${USAGE}`);
    return EXIT_INVALID_INPUT;
  }

  try {
    const rawBrief = await readJson(values.brief, 'brief');
    const briefResult = parseProjectBrief(rawBrief);
    if (!briefResult.success) throw new BriefError(briefResult.errors);

    let draft: ScriptDraft | undefined;
    if (values.draft) {
      const parsed = ScriptDraftSchema.safeParse(await readJson(values.draft, 'bản nháp'));
      if (!parsed.success) {
        throw new AiScriptErrorInput(
          `Bản nháp "${values.draft}" không hợp lệ:\n` +
            parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n'),
        );
      }
      draft = parsed.data;
    }

    const verbose = values.verbose === true;
    const result = await generateVideoSpec(briefResult.data, {
      ...(draft ? { draft } : { anthropic: new Anthropic() }),
      ...(values.model ? { model: values.model } : {}),
      log: verbose ? (m) => console.log(`  ${m}`) : () => {},
    });

    const outPath = resolve(values.out);
    await mkdir(dirname(outPath), { recursive: true });
    await writeFile(outPath, JSON.stringify(result.input, null, 2) + '\n', 'utf8');
    console.log(formatSummary(result));
    console.log(`\nĐã ghi VideoSpec: ${outPath}`);

    if (values.render) {
      // Loaded on demand: pulls in Remotion, which the script step does not need.
      const { renderVideo, describeVoice } = await import('@geovideo/render-worker');
      console.log(`Đang render -> ${values.render} ...`);
      let last = '';
      const voiceover = voiceoverEnabled(values);
      const rendered = await renderVideo({
        spec: result.input,
        outPath: values.render,
        voiceover: voiceover
          ? {
              voice: voiceOverride,
              onVoice: (v) => console.log(`  ${describeVoice(v)}`),
            }
          : false,
        onVoiceover: ({ result: vo, srtPath }) => {
          console.log(`  Giọng đọc: ${vo.clips.length} đoạn, phụ đề: ${srtPath}`);
          for (const c of vo.changes) {
            console.log(`  Kéo dài scene "${c.sceneId}": ${c.fromSec} s -> ${c.toSec} s`);
          }
        },
        onProgress: (p) => {
          const key = `${p.stage}:${Math.floor(p.progress * 10)}`;
          if (key !== last) {
            last = key;
            console.log(`  ${p.stage} ${(p.progress * 100).toFixed(0)}%`);
          }
        },
      });
      console.log(
        `Đã render: ${rendered.outPath}\n  ${rendered.width}x${rendered.height} @ ${rendered.fps}fps, ` +
          `${rendered.durationSec.toFixed(2)} giây, ${(rendered.sizeBytes / 1024 / 1024).toFixed(2)} MB, ` +
          `${(rendered.elapsedMs / 1000).toFixed(1)} giây render` +
          (rendered.voiceover
            ? `
  Phụ đề: ${rendered.voiceover.srtPath}`
            : ''),
      );
    }
    return EXIT_OK;
  } catch (error) {
    if (error instanceof VoiceoverError) {
      console.error(
        `Lỗi giọng đọc: ${error.message}
(Bản kịch bản JSON đã được ghi; dùng --no-voiceover để render không có giọng.)`,
      );
      return EXIT_INVALID_INPUT;
    }
    if (error instanceof AiScriptError) {
      console.error(`Lỗi: ${error.message}`);
      return error.exitCode;
    }
    console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    return EXIT_API_ERROR;
  }
}

process.exitCode = await main(process.argv.slice(2));
