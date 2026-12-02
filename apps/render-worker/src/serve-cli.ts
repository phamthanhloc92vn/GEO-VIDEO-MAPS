#!/usr/bin/env node
import { resolve } from 'node:path';
import { RenderService, MIN_SECRET_LENGTH } from './service.js';

const USAGE = `Usage: npm run serve -w @geovideo/render-worker [-- --port 8791 --out-dir out/serve]

Local render service for the Cloudflare Worker's "local" backend. Listens on 127.0.0.1 ONLY.
Environment:
  RENDER_SERVICE_SECRET   required, >= ${MIN_SECRET_LENGTH} characters; must equal LOCAL_RENDER_SECRET of the Worker
  RENDER_SERVICE_PORT     default 8791`;

function arg(name: string, argv: string[]): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
}

async function main(argv: string[]): Promise<number> {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE);
    return 0;
  }
  const secret = process.env['RENDER_SERVICE_SECRET'] ?? '';
  if (secret.length < MIN_SECRET_LENGTH) {
    console.error(
      `Error: set RENDER_SERVICE_SECRET (>= ${MIN_SECRET_LENGTH} characters).\n\n${USAGE}`,
    );
    return 1;
  }
  const port = Number(arg('port', argv) ?? process.env['RENDER_SERVICE_PORT'] ?? 8791);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error('Error: invalid --port');
    return 1;
  }
  const service = new RenderService({
    secret,
    port,
    host: '127.0.0.1',
    outDir: resolve(arg('out-dir', argv) ?? 'out/serve'),
    log: (m) => console.log(`[render-service] ${m}`),
  });
  const bound = await service.listen();
  console.log(`[render-service] listening on http://127.0.0.1:${bound} (loopback only)`);
  const stop = () => {
    void service.close().then(() => process.exit(0));
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  return await new Promise<number>(() => {});
}

main(process.argv.slice(2)).then(
  (code) => {
    if (code !== 0) process.exit(code);
  },
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
