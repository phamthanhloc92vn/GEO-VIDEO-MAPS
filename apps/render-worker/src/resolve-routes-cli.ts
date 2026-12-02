#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { parseVideoSpec } from '@geovideo/scene-spec';
import { SpecLoadError } from './errors.js';
import { DEFAULT_OSRM_BASE_URL, resolveRoutes } from './routes.js';
import { loadSpecSource } from './spec-source.js';

const USAGE = `Usage: npm run resolve-routes -w @geovideo/render-worker -- --spec <in.json | example> --out <out.json> [--base-url <osrm>]

Fills the missing "route" of every connectivity destination with a road route from the public
OSRM server (${DEFAULT_OSRM_BASE_URL}), simplified (~15 m) and rounded to 5 decimals, and writes
the new spec. Only the origin / destination coordinates are sent. Destinations that cannot be
resolved are left without a route (the scene then draws an arc) and reported as warnings.
Run it once and commit the result: renders never call a routing server.`;

async function main(argv: string[]): Promise<number> {
  let values: { spec?: string; out?: string; 'base-url'?: string; help?: boolean };
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        spec: { type: 'string' },
        out: { type: 'string' },
        'base-url': { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    console.error(`Error: ${(error as Error).message}\n\n${USAGE}`);
    return 1;
  }
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  if (!values.spec || !values.out) {
    console.error(`Error: --spec and --out are required\n\n${USAGE}`);
    return 1;
  }

  let raw: unknown;
  try {
    raw = await loadSpecSource(values.spec);
  } catch (error) {
    if (error instanceof SpecLoadError) {
      console.error(`Error: ${error.message}`);
      return 1;
    }
    throw error;
  }
  const parsed = parseVideoSpec(raw);
  if (!parsed.success) {
    console.error('Error: the input spec is invalid:');
    for (const e of parsed.errors) console.error(`  ${e.path}: ${e.message}`);
    return 1;
  }

  // Resolve on the RAW json (not the parsed copy) so the output keeps the author's key order and
  // adds no schema defaults; the result is re-validated below.
  const result = await resolveRoutes(raw as typeof parsed.data, {
    ...(values['base-url'] ? { baseUrl: values['base-url'] } : {}),
  });
  for (const w of result.warnings) {
    console.warn(`Warning: ${w.sceneId} / ${w.destination}: ${w.message}`);
  }
  const check = parseVideoSpec(result.spec);
  if (!check.success) {
    console.error('Error: the resolved spec is invalid (this is a bug).');
    return 1;
  }
  const outPath = resolve(values.out);
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, JSON.stringify(result.spec, null, 2) + '\n', 'utf8');
  console.log(
    `Routes: ${result.resolved} resolved, ${result.skipped} already present, ` +
      `${result.warnings.length} failed -> ${outPath}`,
  );
  return result.warnings.length > 0 ? 2 : 0;
}

process.exitCode = await main(process.argv.slice(2));
