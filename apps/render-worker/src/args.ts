import { parseArgs } from 'node:util';

export interface CliOptions {
  spec: string;
  out: string;
  composition: string;
  concurrency?: number;
  crf?: number;
  help: boolean;
}

export const USAGE = `Usage: npm run render -w apps/render-worker -- --spec <path.json | example> --out <file.mp4> [options]

Options:
  --spec <path|example>   VideoSpec JSON file, or "example" for the built-in example (required)
  --out <file.mp4>        Output file (required)
  --composition <id>      RealEstateVideo (default) or GlobeZoomOnly
                          (GlobeZoomOnly with --spec example renders the 8s globe-only spec)
  --concurrency <n>       Parallel Chrome tabs (default: min(4, cores/2), at least 1)
  --crf <n>               H.264 quality 0-51, lower is better (default: Remotion default)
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
      help: { type: 'boolean', short: 'h' },
    },
    strict: true,
    allowPositionals: false,
  });
  if (values.help) {
    return { spec: '', out: '', composition: 'RealEstateVideo', help: true };
  }
  if (!values.spec) throw new Error('Missing --spec <path.json | example>');
  if (!values.out) throw new Error('Missing --out <file.mp4>');
  const opts: CliOptions = {
    spec: values.spec,
    out: values.out,
    composition: values.composition ?? 'RealEstateVideo',
    help: false,
  };
  const concurrency = toInt('concurrency', values.concurrency, 1, 64);
  if (concurrency !== undefined) opts.concurrency = concurrency;
  const crf = toInt('crf', values.crf, 0, 51);
  if (crf !== undefined) opts.crf = crf;
  return opts;
}
