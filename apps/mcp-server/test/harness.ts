import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { Geocoder } from '@geovideo/geo-services';
import type { FetchLike } from '@geovideo/geo-services';
import { Workspace, createGeoVideoServer } from '../src/lib.js';
import type {
  GeoVideoServer,
  JobResult,
  RenderJobRequest,
  ServerDeps,
  StillRequest,
  StillResponse,
} from '../src/lib.js';

/** 1x1 transparent PNG. */
export const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

type World = Record<string, [number, number, string, string]>;
export const WORLD: World = {
  'linh trung': [106.7655, 10.8467, 'highway', 'primary'],
  'bình thái': [106.7639, 10.8326, 'railway', 'station'],
  vincom: [106.7406, 10.802, 'shop', 'mall'],
  'bệnh viện': [106.7457, 10.8631, 'amenity', 'hospital'],
  'tân sơn nhất': [106.6563, 10.818, 'aeroway', 'aerodrome'],
};

export interface FakeNet {
  fetch: FetchLike;
  nominatim: string[];
  osrm: string[];
  world: World;
}

/** Fake Nominatim + OSRM over one injected fetch (no network). */
export function fakeNet(world: World = { ...WORLD }): FakeNet {
  const net: FakeNet = { fetch: undefined as never, nominatim: [], osrm: [], world };
  net.fetch = async (url) => {
    const u = new URL(url);
    if (u.hostname.includes('nominatim')) {
      const q = (u.searchParams.get('q') ?? '').toLowerCase();
      net.nominatim.push(q);
      const key = Object.keys(net.world).find((k) => q.includes(k));
      const hit = key ? net.world[key] : undefined;
      const body = hit
        ? [
            {
              lat: String(hit[1]),
              lon: String(hit[0]),
              display_name: `Kết quả cho ${q}`,
              category: hit[2],
              type: hit[3],
              importance: 0.5,
            },
          ]
        : [];
      return { ok: true, status: 200, json: async () => body };
    }
    net.osrm.push(url);
    const m = /\/route\/v1\/\w+\/([\d.-]+),([\d.-]+);([\d.-]+),([\d.-]+)\?/.exec(url);
    if (!m) return { ok: false, status: 400, json: async () => ({}) };
    const from: [number, number] = [Number(m[1]), Number(m[2])];
    const to: [number, number] = [Number(m[3]), Number(m[4])];
    const mid: [number, number] = [(from[0] + to[0]) / 2 + 0.002, (from[1] + to[1]) / 2];
    return {
      ok: true,
      status: 200,
      json: async () => ({
        code: 'Ok',
        routes: [{ duration: 540, distance: 3000, geometry: { coordinates: [from, mid, to] } }],
      }),
    };
  };
  return net;
}

export interface Harness {
  dir: string;
  workspace: Workspace;
  studioPublicDir: string;
  net: FakeNet;
  stills: StillRequest[];
  renders: RenderJobRequest[];
  /** Hold every fake render until `release()` is called. */
  gate: { hold: boolean; release(): void };
  app: GeoVideoServer;
  client: Client;
  call(name: string, args?: Record<string, unknown>): Promise<CallToolResult>;
  json(result: CallToolResult): any;
  close(): Promise<void>;
}

export interface HarnessOptions {
  env?: Record<string, string | undefined>;
  /** Create fake Piper files and point PIPER_* at them. */
  piper?: boolean;
  failRender?: string;
  renderDelayHold?: boolean;
  /** Customise the fake still renderer. */
  still?: (req: StillRequest) => Promise<StillResponse>;
}

export async function makeHarness(options: HarnessOptions = {}): Promise<Harness> {
  const dir = await mkdtemp(join(tmpdir(), 'gv-mcp-'));
  const workspace = new Workspace(join(dir, 'workspace'));
  const studioPublicDir = join(dir, 'studio-public');
  await mkdir(join(studioPublicDir, 'sample'), { recursive: true });
  for (const f of [
    'phong-khach.svg',
    'ho-boi.svg',
    'mat-bang-2pn.svg',
    'logo.svg',
    'nhac-nen.m4a',
  ]) {
    await writeFile(join(studioPublicDir, 'sample', f), 'x');
  }
  const net = fakeNet();
  const env: Record<string, string | undefined> = { ...options.env };
  if (options.piper) {
    for (const f of ['piper.exe', 'voice.onnx', 'voice.onnx.json'])
      await writeFile(join(dir, f), 'x');
    env['PIPER_PATH'] = join(dir, 'piper.exe');
    env['PIPER_MODEL'] = join(dir, 'voice.onnx');
    env['PIPER_CONFIG'] = join(dir, 'voice.onnx.json');
  }
  const stills: StillRequest[] = [];
  const renders: RenderJobRequest[] = [];
  let release = (): void => {};
  const gate = {
    hold: options.renderDelayHold ?? false,
    release: () => release(),
  };

  const deps: ServerDeps = {
    workspace,
    studioPublicDir,
    geocoder: new Geocoder({ fetch: net.fetch, minIntervalMs: 0, sleep: async () => {} }),
    fetch: net.fetch,
    env,
    renderStill:
      options.still ??
      (async (req) => {
        stills.push(req);
        return {
          data: PNG_1X1,
          mimeType: req.format === 'png' ? 'image/png' : 'image/jpeg',
          frame: req.frame,
          timeSec: req.frame / req.spec.meta.fps,
          width: 1024,
          height: 576,
          elapsedMs: 5,
        };
      }),
    runRender: async (req, ctx) => {
      renders.push(req);
      ctx.stage({ stage: 'bundling', progress: 1, message: 'bundle' });
      if (gate.hold) {
        await new Promise<void>((resolve) => {
          release = resolve;
          ctx.signal.addEventListener('abort', () => resolve(), { once: true });
        });
      }
      if (ctx.signal.aborted) throw new Error('aborted');
      ctx.stage({ stage: 'rendering', progress: 0.5, etaSec: 10, message: 'frames' });
      if (options.failRender) throw new Error(options.failRender);
      ctx.stage({ stage: 'encoding', progress: 0.5 });
      const result: JobResult = {
        outputs: { mp4: `projects/${req.projectId}/renders/${ctx.jobId}/${req.outputName}.mp4` },
        sizeBytes: 1234,
        durationSec: 10,
        width: 1280,
        height: 720,
        fps: 30,
      };
      return result;
    },
  };

  const app = await createGeoVideoServer(deps);
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([app.server.connect(serverTransport), client.connect(clientTransport)]);

  return {
    dir,
    workspace,
    studioPublicDir,
    net,
    stills,
    renders,
    gate,
    app,
    client,
    call: async (name, args = {}) =>
      (await client.callTool({ name, arguments: args })) as CallToolResult,
    json: (result) => result.structuredContent,
    close: async () => {
      gate.release();
      await app.queue.whenIdle();
      await client.close();
      await app.server.close();
      // Job records are written fire-and-forget after a job settles; retry until they are flushed.
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    },
  };
}

export function textOf(result: CallToolResult): string {
  return result.content
    .filter((c): c is { type: 'text'; text: string } => c.type === 'text')
    .map((c) => c.text)
    .join('\n');
}
