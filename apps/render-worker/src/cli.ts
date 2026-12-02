#!/usr/bin/env node
import { parseCliArgs, USAGE } from './args.js';
import type { CliOptions } from './args.js';
import { defaultConcurrency } from './concurrency.js';
import { parseVideoSpec } from '@geovideo/scene-spec';
import { RenderCancelledError, SpecLoadError, SpecValidationError } from './errors.js';
import { VoiceoverError } from '@geovideo/voiceover';
import { formatProgressLine } from './progress.js';
import { renderVideo } from './render.js';
import { describeVoice } from './voiceover.js';
import { resolveRoutes } from './routes.js';
import {
  CONNECTIVITY_ONLY_COMPOSITION,
  EXAMPLE_KEYWORD,
  GLOBE_ONLY_COMPOSITION,
  LOCATION_ONLY_COMPOSITION,
  loadSpecSource,
  makeConnectivityOnlySpec,
  makeGlobeOnlySpec,
  makeLocationOnlySpec,
} from './spec-source.js';

async function main(argv: string[]): Promise<number> {
  let opts: CliOptions;
  try {
    opts = parseCliArgs(argv);
  } catch (error) {
    console.error(`Error: ${(error as Error).message}\n\n${USAGE}`);
    return 1;
  }
  if (opts.help) {
    console.log(USAGE);
    return 0;
  }

  let spec: unknown;
  try {
    spec = await loadSpecSource(opts.spec);
  } catch (error) {
    if (error instanceof SpecLoadError) {
      console.error(`Error: ${error.message}`);
      return 1;
    }
    throw error;
  }
  if (opts.spec === EXAMPLE_KEYWORD && opts.composition === GLOBE_ONLY_COMPOSITION) {
    spec = makeGlobeOnlySpec();
  }
  if (opts.spec === EXAMPLE_KEYWORD && opts.composition === LOCATION_ONLY_COMPOSITION) {
    spec = makeLocationOnlySpec();
  }
  if (opts.spec === EXAMPLE_KEYWORD && opts.composition === CONNECTIVITY_ONLY_COMPOSITION) {
    spec = makeConnectivityOnlySpec();
  }

  if (opts.resolveRoutes) {
    // Invalid specs are left for renderVideo to report (it prints every error by path).
    if (parseVideoSpec(spec).success) {
      const resolved = await resolveRoutes(spec as Parameters<typeof resolveRoutes>[0]);
      spec = resolved.spec;
      console.log(
        `Routes: ${resolved.resolved} resolved, ${resolved.skipped} already present, ` +
          `${resolved.warnings.length} failed`,
      );
      for (const w of resolved.warnings) {
        console.warn(`Warning: ${w.sceneId} / ${w.destination}: ${w.message}`);
      }
    }
  }

  const concurrency = opts.concurrency ?? defaultConcurrency();
  console.log(`Rendering ${opts.composition} -> ${opts.out} (concurrency ${concurrency})`);

  const controller = new AbortController();
  process.once('SIGINT', () => controller.abort());

  const isTty = Boolean(process.stdout.isTTY);
  let lastLine = '';
  let lastBucket = '';
  try {
    const result = await renderVideo({
      spec,
      outPath: opts.out,
      compositionId: opts.composition,
      concurrency,
      signal: controller.signal,
      voiceover: opts.voiceover
        ? {
            voice: {
              provider: opts.voiceProvider,
              voice: opts.voice,
              speed: opts.voiceSpeed,
            },
            onVoice: (v) => console.log(describeVoice(v)),
          }
        : false,
      onVoiceover: ({ result, srtPath }) => {
        const cached = result.clips.filter((c) => c.cached).length;
        console.log(
          `Giọng đọc: ${result.clips.length} đoạn (${cached} lấy từ cache), phụ đề: ${srtPath}`,
        );
        for (const c of result.changes) {
          console.log(
            `  Kéo dài scene "${c.sceneId}": ${c.fromSec} s -> ${c.toSec} s (${c.reason})`,
          );
        }
        if (result.changes.length === 0) console.log('  Không scene nào cần kéo dài.');
      },
      ...(opts.crf !== undefined ? { crf: opts.crf } : {}),
      onProgress: (p) => {
        const line = formatProgressLine(p);
        if (line === lastLine) return;
        lastLine = line;
        if (isTty) {
          process.stdout.write(`\r${line}\x1b[K`);
          return;
        }
        // Non-interactive output (pipes, CI): one line per 10% step per stage.
        const bucket = `${p.stage}:${Math.floor(p.progress * 10)}`;
        if (bucket !== lastBucket) {
          lastBucket = bucket;
          console.log(line);
        }
      },
    });
    if (isTty) process.stdout.write('\n');
    console.log(
      `Done: ${result.outPath}\n` +
        `  ${result.width}x${result.height} @ ${result.fps}fps, ${result.durationSec.toFixed(2)}s, ` +
        `${result.totalFrames} frames\n` +
        `  ${(result.sizeBytes / 1024 / 1024).toFixed(2)} MB in ${(result.elapsedMs / 1000).toFixed(1)}s`,
    );
    return 0;
  } catch (error) {
    if (isTty) process.stdout.write('\n');
    if (error instanceof SpecValidationError) {
      console.error(`Error: ${error.message}`);
    } else if (error instanceof VoiceoverError) {
      console.error(`Lỗi giọng đọc: ${error.message}`);
    } else if (error instanceof RenderCancelledError) {
      console.error('Cancelled.');
    } else {
      console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    }
    return 1;
  }
}

process.exitCode = await main(process.argv.slice(2));
