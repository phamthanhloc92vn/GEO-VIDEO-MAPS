import { createHash, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { LOCAL_RENDER_SECRET_HEADER, LocalRenderRequestSchema } from '@geovideo/cloud-contract';
import type { LocalRenderState, LocalRenderStatus } from '@geovideo/cloud-contract';
import { parseVideoSpec } from '@geovideo/scene-spec';
import type { VideoSpec } from '@geovideo/scene-spec';
import { RenderCancelledError } from './errors.js';
import { probeVideo } from './probe.js';
import type { RenderProgress } from './progress.js';
import { renderVideo } from './render.js';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);
const MAX_BODY_BYTES = 4 * 1024 * 1024;
export const MIN_SECRET_LENGTH = 16;

export interface ServiceRenderRequest {
  id: string;
  spec: VideoSpec;
  outPath: string;
  compositionId?: string | undefined;
  crf?: number | undefined;
  signal: AbortSignal;
  onProgress: (p: RenderProgress) => void;
}

export interface ServiceRenderResult {
  sizeBytes: number;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
}

/** Default renderer: the real renderVideo (Remotion + headless Chrome) followed by ffprobe. */
export const defaultRenderer = async (req: ServiceRenderRequest): Promise<ServiceRenderResult> => {
  const result = await renderVideo({
    spec: req.spec,
    outPath: req.outPath,
    signal: req.signal,
    onProgress: req.onProgress,
    ...(req.compositionId ? { compositionId: req.compositionId } : {}),
    ...(req.crf !== undefined ? { crf: req.crf } : {}),
  });
  const probe = await probeVideo(req.outPath);
  return {
    sizeBytes: result.sizeBytes,
    durationSec: probe.durationSec,
    width: probe.width,
    height: probe.height,
    fps: probe.fps,
    hasAudio: probe.hasAudio,
  };
};

export interface RenderServiceOptions {
  secret: string;
  /** Folder for finished MP4s: `<outDir>/<id>/video.mp4`. */
  outDir: string;
  /** Only loopback hosts are accepted (127.0.0.1 by default). */
  host?: string;
  port?: number;
  renderer?: (req: ServiceRenderRequest) => Promise<ServiceRenderResult>;
  log?: (message: string) => void;
}

interface Job {
  id: string;
  spec: VideoSpec;
  compositionId: string | undefined;
  crf: number | undefined;
  state: LocalRenderState;
  progress: number;
  stage: string;
  message: string | null;
  error: string | null;
  output: ServiceRenderResult | null;
  controller: AbortController;
  outPath: string;
}

const sha = (s: string) => createHash('sha256').update(s).digest();

/** Share of the 0..1 bar per stage: bundling 0-10 %, rendering 10-90 %, encoding 90-99 %. */
export function overallProgress(p: RenderProgress): number {
  switch (p.stage) {
    case 'bundling':
      return 0.1 * p.progress;
    case 'rendering':
      return 0.1 + 0.8 * p.progress;
    case 'encoding':
      return 0.9 + 0.09 * p.progress;
    default:
      return 1;
  }
}

/**
 * The local render service ("serve" mode): an HTTP API over renderVideo for the Cloudflare Worker's
 * `local` backend. One render at a time (FIFO), in-memory job table, shared-secret header,
 * loopback only. Endpoints:
 *   POST   /render             {id, spec}  -> 202   (idempotent per id)
 *   GET    /render/:id                     -> LocalRenderStatus
 *   GET    /render/:id/file                -> the MP4 (when done)
 *   DELETE /render/:id                     -> cancel (and forget a finished job)
 */
export class RenderService {
  private readonly jobs = new Map<string, Job>();
  private readonly fifo: string[] = [];
  private running = false;
  private server: Server | null = null;
  private readonly renderer: NonNullable<RenderServiceOptions['renderer']>;
  private readonly log: (message: string) => void;
  private readonly secretHash: Buffer;

  constructor(private readonly options: RenderServiceOptions) {
    if (options.secret.length < MIN_SECRET_LENGTH) {
      throw new Error(`Secret must be at least ${MIN_SECRET_LENGTH} characters.`);
    }
    const host = options.host ?? '127.0.0.1';
    if (!LOOPBACK_HOSTS.has(host)) {
      throw new Error(
        `Refusing to bind to "${host}": the render service only listens on loopback.`,
      );
    }
    this.renderer = options.renderer ?? defaultRenderer;
    this.log = options.log ?? (() => {});
    this.secretHash = sha(options.secret);
  }

  /** Starts listening; resolves with the bound port (use port 0 for a random one). */
  listen(): Promise<number> {
    const host = this.options.host ?? '127.0.0.1';
    this.server = createServer((req, res) => {
      this.handle(req, res).catch((error) => {
        this.log(`unhandled: ${String(error)}`);
        if (!res.headersSent) this.send(res, 500, { error: 'internal error' });
        else res.destroy();
      });
    });
    return new Promise((resolve, reject) => {
      this.server?.once('error', reject);
      this.server?.listen(this.options.port ?? 0, host, () => {
        resolve((this.server?.address() as AddressInfo).port);
      });
    });
  }

  async close(): Promise<void> {
    for (const job of this.jobs.values()) job.controller.abort();
    await new Promise<void>((resolve) => {
      if (!this.server) return resolve();
      this.server.close(() => resolve());
      this.server.closeAllConnections();
    });
  }

  // ------------------------------------------------------------------ http

  private send(res: ServerResponse, status: number, body: unknown, close = false): void {
    const text = JSON.stringify(body);
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(text),
      'cache-control': 'no-store',
      ...(close ? { connection: 'close' } : {}),
    });
    res.end(text);
  }

  private authorized(req: IncomingMessage): boolean {
    const header = req.headers[LOCAL_RENDER_SECRET_HEADER];
    const value = Array.isArray(header) ? header[0] : header;
    return typeof value === 'string' && timingSafeEqual(sha(value), this.secretHash);
  }

  /** DNS-rebinding guard: a browser tab on evil.example resolving to 127.0.0.1 sends another Host. */
  private hostAllowed(req: IncomingMessage): boolean {
    const host = (req.headers.host ?? '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
    return LOOPBACK_HOSTS.has(host);
  }

  private async readBody(req: IncomingMessage): Promise<unknown> {
    if (Number(req.headers['content-length'] ?? 0) > MAX_BODY_BYTES) {
      throw Object.assign(new Error('body too large'), { status: 413 });
    }
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of req) {
      total += (chunk as Buffer).length;
      if (total > MAX_BODY_BYTES) throw Object.assign(new Error('body too large'), { status: 413 });
      chunks.push(chunk as Buffer);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    } catch {
      throw Object.assign(new Error('invalid JSON'), { status: 400 });
    }
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.hostAllowed(req)) return this.send(res, 403, { error: 'host not allowed' });
    if (!this.authorized(req)) return this.send(res, 401, { error: 'unauthorized' });
    const url = new URL(req.url ?? '/', 'http://localhost');
    const parts = url.pathname.split('/').filter(Boolean);
    const method = req.method ?? 'GET';

    if (parts[0] === 'health' && method === 'GET') return this.send(res, 200, { ok: true });
    if (parts[0] !== 'render') return this.send(res, 404, { error: 'not found' });

    try {
      if (parts.length === 1 && method === 'POST') return await this.create(req, res);
      const id = parts[1];
      if (!id || !/^[A-Za-z0-9_-]{1,100}$/.test(id))
        return this.send(res, 404, { error: 'not found' });
      if (parts.length === 2 && method === 'GET') return this.status(res, id);
      if (parts.length === 2 && method === 'DELETE') return await this.cancel(res, id);
      if (parts.length === 3 && parts[2] === 'file' && method === 'GET')
        return await this.file(res, id);
    } catch (error) {
      const status = (error as { status?: number }).status ?? 500;
      if (status === 413) {
        // answer first; the rest of the upload is read and thrown away so the client sees the 413
        req.resume();
        return this.send(res, status, { error: (error as Error).message });
      }
      return this.send(res, status, { error: (error as Error).message });
    }
    this.send(res, 404, { error: 'not found' });
  }

  private async create(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const parsed = LocalRenderRequestSchema.safeParse(await this.readBody(req));
    if (!parsed.success) {
      return this.send(res, 400, {
        error: 'invalid request',
        issues: parsed.error.issues.map((i) => i.message),
      });
    }
    const { id } = parsed.data;
    if (this.jobs.has(id)) return this.send(res, 202, { id, state: this.jobs.get(id)?.state }); // idempotent
    const spec = parseVideoSpec(parsed.data.spec);
    if (!spec.success) {
      return this.send(res, 422, {
        error: 'invalid spec',
        issues: spec.errors.slice(0, 20).map((e) => `${e.path}: ${e.message}`),
      });
    }
    const dir = join(this.options.outDir, id);
    await mkdir(dir, { recursive: true });
    const job: Job = {
      id,
      spec: spec.data,
      compositionId: parsed.data.compositionId,
      crf: parsed.data.crf,
      state: 'queued',
      progress: 0,
      stage: 'queued',
      message: 'Đang chờ trong hàng đợi',
      error: null,
      output: null,
      controller: new AbortController(),
      outPath: join(dir, 'video.mp4'),
    };
    this.jobs.set(id, job);
    this.fifo.push(id);
    void this.pump();
    this.send(res, 202, { id, state: job.state });
  }

  private statusOf(job: Job): LocalRenderStatus {
    return {
      id: job.id,
      state: job.state,
      progress: Math.max(0, Math.min(1, job.progress)),
      stage: job.stage,
      message: job.message,
      error: job.error,
      output: job.output ? { fileName: 'video.mp4', ...job.output } : null,
    };
  }

  private status(res: ServerResponse, id: string): void {
    const job = this.jobs.get(id);
    if (!job) return this.send(res, 404, { error: 'unknown render id' });
    this.send(res, 200, this.statusOf(job));
  }

  private async cancel(res: ServerResponse, id: string): Promise<void> {
    const job = this.jobs.get(id);
    if (!job) return this.send(res, 404, { error: 'unknown render id' });
    if (job.state === 'queued' || job.state === 'running') {
      job.controller.abort();
      if (job.state === 'queued') {
        job.state = 'cancelled';
        job.stage = 'cancelled';
        job.message = null;
        const at = this.fifo.indexOf(id);
        if (at >= 0) this.fifo.splice(at, 1);
      }
    } else {
      // finished: free the disk
      this.jobs.delete(id);
      await rm(join(this.options.outDir, id), { recursive: true, force: true });
    }
    this.send(res, 200, { id, state: job.state });
  }

  private async file(res: ServerResponse, id: string): Promise<void> {
    const job = this.jobs.get(id);
    if (!job || job.state !== 'done') return this.send(res, 404, { error: 'file not ready' });
    const { size } = await stat(job.outPath);
    res.writeHead(200, {
      'content-type': 'video/mp4',
      'content-length': size,
      'cache-control': 'no-store',
    });
    createReadStream(job.outPath).pipe(res);
  }

  // ------------------------------------------------------------------ queue

  private async pump(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (let id = this.fifo.shift(); id !== undefined; id = this.fifo.shift()) {
        const job = this.jobs.get(id);
        if (!job || job.state !== 'queued') continue;
        await this.run(job);
      }
    } finally {
      this.running = false;
    }
  }

  private async run(job: Job): Promise<void> {
    job.state = 'running';
    job.stage = 'starting';
    job.message = 'Bắt đầu render';
    this.log(`render ${job.id} started`);
    try {
      job.output = await this.renderer({
        id: job.id,
        spec: job.spec,
        outPath: job.outPath,
        compositionId: job.compositionId,
        crf: job.crf,
        signal: job.controller.signal,
        onProgress: (p) => {
          job.progress = overallProgress(p);
          job.stage = p.stage;
          job.message =
            p.stage === 'bundling'
              ? 'Bundle dự án'
              : `${p.stage} ${p.renderedFrames}/${p.totalFrames}${p.etaSec !== undefined ? `, còn ~${p.etaSec}s` : ''}`;
        },
      });
      job.state = 'done';
      job.progress = 1;
      job.stage = 'done';
      job.message = null;
      this.log(`render ${job.id} done (${job.output.sizeBytes} bytes)`);
    } catch (error) {
      if (error instanceof RenderCancelledError || job.controller.signal.aborted) {
        job.state = 'cancelled';
        job.stage = 'cancelled';
        job.message = null;
      } else {
        job.state = 'failed';
        job.stage = 'failed';
        job.message = null;
        job.error = error instanceof Error ? error.message : String(error);
        this.log(`render ${job.id} failed: ${job.error}`);
      }
    }
  }
}
