import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Writable } from 'node:stream';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Geocoder } from '@geovideo/geo-services';
import type { FetchLike } from '@geovideo/geo-services';
import { createRealRenderers } from './real.js';
import { createGeoVideoServer } from './server.js';
import { WORKSPACE_ENV, Workspace } from './workspace.js';

const here = dirname(fileURLToPath(import.meta.url));
/** <repo>: this file is apps/mcp-server/{src,dist}/main.* */
export const REPO_ROOT = resolve(here, '..', '..', '..');

export function resolveWorkspaceRoot(
  env: Record<string, string | undefined> = process.env,
): string {
  const configured = env[WORKSPACE_ENV]?.trim();
  return configured ? resolve(REPO_ROOT, configured) : resolve(REPO_ROOT, 'workspace');
}

/**
 * stdout IS the MCP channel: a single stray byte (a library calling console.log, Remotion's
 * progress output, ...) corrupts the protocol. Give the transport the REAL stdout through a private
 * stream, then redirect everything else that writes to process.stdout / console.log to stderr.
 */
export function guardStdout(): Writable {
  const realWrite = process.stdout.write.bind(process.stdout) as (
    chunk: unknown,
    encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ) => boolean;
  const channel = new Writable({
    write(chunk, encoding, callback) {
      realWrite(chunk, encoding, callback);
    },
  });
  const toStderr = ((chunk: unknown, ...rest: unknown[]) =>
    (process.stderr.write as (...a: unknown[]) => boolean)(
      chunk,
      ...rest,
    )) as typeof process.stdout.write;
  process.stdout.write = toStderr;
  console.log = console.info = console.debug = (...args: unknown[]) => console.error(...args);
  return channel;
}

const log = (message: string): void => {
  process.stderr.write(`[geovideo-mcp] ${message}\n`);
};

export async function runStdioServer(): Promise<void> {
  const channel = guardStdout();
  process.on('uncaughtException', (error) =>
    log(`uncaughtException: ${error.stack ?? error.message}`),
  );
  process.on('unhandledRejection', (reason) =>
    log(
      `unhandledRejection: ${reason instanceof Error ? (reason.stack ?? reason.message) : String(reason)}`,
    ),
  );

  const { STUDIO_PUBLIC_DIR } = await import('@geovideo/render-worker');
  const workspace = new Workspace(resolveWorkspaceRoot());
  const concurrency = Number(process.env['GEOVIDEO_CONCURRENCY']);
  const { renderStill, runRender } = createRealRenderers({
    workspace,
    log,
    ...(Number.isInteger(concurrency) && concurrency > 0 ? { concurrency } : {}),
  });
  const fetchFn: FetchLike = (input, init) => fetch(input, init) as ReturnType<FetchLike>;
  const { server, queue } = await createGeoVideoServer({
    workspace,
    studioPublicDir: STUDIO_PUBLIC_DIR,
    geocoder: new Geocoder({ fetch: fetchFn }),
    fetch: fetchFn,
    renderStill,
    runRender,
    env: process.env,
    log,
  });

  const transport = new StdioServerTransport(process.stdin, channel);
  let closing = false;
  const shutdown = (reason: string): void => {
    if (closing) return;
    closing = true;
    log(`dừng server (${reason})`);
    for (const job of queue.list()) {
      if (job.state !== 'done' && job.state !== 'failed' && job.state !== 'cancelled')
        queue.cancel(job.id);
    }
    const timer = setTimeout(() => process.exit(0), 5000);
    void queue.whenIdle().then(() => {
      clearTimeout(timer);
      process.exit(0);
    });
  };
  transport.onclose = () => shutdown('client đóng kết nối');
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));

  await server.connect(transport);
  log(`sẵn sàng. Workspace: ${workspace.root}`);
}
