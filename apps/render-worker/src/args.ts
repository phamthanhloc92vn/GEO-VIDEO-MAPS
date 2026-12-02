import { parseArgs } from 'node:util';
import { parseVoiceFlags } from '@geovideo/voiceover';

export interface CliOptions {
  spec: string;
  out: string;
  composition: string;
  concurrency?: number;
  crf?: number;
  /** Resolve missing connectivity routes via OSRM before rendering (needs Internet). */
  resolveRoutes: boolean;
  /** Piper voice-over + subtitles (+ <out>.srt). */
  voiceover: boolean;
  /** Per-render override of the spec's audio.voice (needs --voiceover). */
  voiceProvider?: 'piper' | 'fptai';
  voice?: string;
  voiceSpeed?: number;
  help: boolean;
}

export const USAGE = `Usage: npm run render -w apps/render-worker -- --spec <path.json | example> --out <file.mp4> [options]

Options:
  --spec <path|example>   VideoSpec JSON file, or "example" for the built-in example (required)
  --out <file.mp4>        Output file (required)
  --composition <id>      RealEstateVideo (default), GlobeZoomOnly, LocationOnly or ConnectivityOnly
                          (with --spec example they render the single globe / location / connectivity scene)
  --concurrency <n>       Parallel Chrome tabs (default: min(4, cores/2), at least 1)
  --crf <n>               H.264 quality 0-51, lower is better (default: Remotion default)
  --resolve-routes        Fetch missing connectivity road routes from the public OSRM server first
                          (off by default; renders never need the network for routing)
  --voiceover             Piper voice-over for every scene with narration (scenes are extended to fit),
                          burned-in subtitles and <out>.srt (run "npm run setup:piper" once first)
  --voice-provider <id>   piper (default, free, offline) or fptai (needs env FPT_AI_API_KEY; the
                          narration text is sent to FPT.AI servers). Overrides the spec's audio.voice
  --voice <id>            Voice id (piper: model name; fptai: banmai, lannhi, leminh, myan, thuminh,
                          giahuy, linhsan; default banmai)
  --voice-speed <n>       FPT.AI speed, integer -3..3 (0 = normal; write
                          negatives as --voice-speed=-1)
  -h, --help              Show this help`;

function toInt(
  name: string,
  raw: string | undefined,
  min: number,
  max: number,
): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`--${name} must be an integer between ${min} and ${max} (got "${raw}")`);
  }
  return n;
}

/** Throws Error with a readable message on bad input. */
export function parseCliArgs(argv: string[]): CliOptions {
  const { values } = parseArgs({
    args: argv,
    options: {
      spec: { type: 'string' },
      out: { type: 'string' },
      composition: { type: 'string' },
      concurrency: { type: 'string' },
      crf: { type: 'string' },
      'resolve-routes': { type: 'boolean' },
      voiceover: { type: 'boolean' },
      'voice-provider': { type: 'string' },
      voice: { type: 'string' },
      'voice-speed': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
    strict: true,
    allowPositionals: false,
  });
  if (values.help) {
    return {
      spec: '',
      out: '',
      composition: 'RealEstateVideo',
      resolveRoutes: false,
      voiceover: false,
      help: true,
    };
  }
  if (!values.spec) throw new Error('Missing --spec <path.json | example>');
  if (!values.out) throw new Error('Missing --out <file.mp4>');
  const opts: CliOptions = {
    spec: values.spec,
    out: values.out,
    composition: values.composition ?? 'RealEstateVideo',
    resolveRoutes: values['resolve-routes'] ?? false,
    voiceover: values.voiceover ?? false,
    help: false,
  };
  const voice = parseVoiceFlags({
    provider: values['voice-provider'],
    voice: values.voice,
    speed: values['voice-speed'],
  });
  if (voice.provider !== undefined) opts.voiceProvider = voice.provider;
  if (voice.voice !== undefined) opts.voice = voice.voice;
  if (voice.speed !== undefined) opts.voiceSpeed = voice.speed;
  if (!opts.voiceover && Object.keys(voice).length > 0) {
    throw new Error(
      '--voice-provider / --voice / --voice-speed only work together with --voiceover',
    );
  }
  const concurrency = toInt('concurrency', values.concurrency, 1, 64);
  if (concurrency !== undefined) opts.concurrency = concurrency;
  const crf = toInt('crf', values.crf, 0, 51);
  if (crf !== undefined) opts.crf = crf;
  return opts;
}
