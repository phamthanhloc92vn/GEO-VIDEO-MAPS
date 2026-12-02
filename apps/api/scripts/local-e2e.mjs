#!/usr/bin/env node
// Live LOCAL end-to-end test of the whole cloud flow, with no cloud account:
//
//   this script --HTTP--> `wrangler dev` (Worker API + emulated D1 / R2 / Queues, workerd)
//                              |-- queue consumer --> TTS local server (Piper on this PC)   [apps/tts-lambda serve]
//                              |-- queue consumer --> local render service (Remotion)        [apps/render-worker serve]
//
// Prerequisites: `npm run build`, `npm run setup:piper`, ffmpeg/ffprobe on PATH, Internet (map tiles).
// Usage:         npm run e2e:local -w @geovideo/api
//
// It starts the three processes, runs the flow, prints timings and stops everything. Secrets are random
// per run and live in apps/api/.dev.vars (gitignored; written only when the file does not exist and
// removed again afterwards). State of the emulated D1/R2/queue goes to apps/api/out/e2e/state (fresh each run).
/* global console, process, fetch, AbortSignal, setTimeout, URL, structuredClone */
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  createWriteStream,
  readFileSync,
  writeFileSync,
  rmSync,
  mkdirSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const apiDir = resolve(here, '..');
const repo = resolve(apiDir, '..', '..');
const outDir = join(apiDir, 'out', 'e2e');
const stateDir = join(outDir, 'state');
const devVarsPath = join(apiDir, '.dev.vars');

const PORT_API = Number(process.env.E2E_API_PORT ?? 8787);
const PORT_RENDER = Number(process.env.E2E_RENDER_PORT ?? 8791);
const PORT_TTS = Number(process.env.E2E_TTS_PORT ?? 8792);
const API = `http://127.0.0.1:${PORT_API}`;
const RENDER_TIMEOUT_MS = 15 * 60_000;

const t0 = Date.now();
const stamp = () => `[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s]`;
const log = (...a) => console.log(stamp(), ...a);

// ------------------------------------------------------------------------------------------------ helpers

const children = [];
let deadChild = null;
function start(name, command, args, options) {
  mkdirSync(outDir, { recursive: true });
  const logFile = createWriteStream(join(outDir, `${name}.log`));
  const child = spawn(command, args, {
    ...options,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stdout.pipe(logFile);
  child.stderr.pipe(logFile);
  child.on('exit', (code) => {
    if (!child.killedByUs) {
      deadChild = name;
      log(`${name} exited early (code ${code}), see out/e2e/${name}.log`);
    }
  });
  children.push({ name, child });
  return child;
}

async function stopAll() {
  for (const { child } of children) {
    child.killedByUs = true;
    try {
      if (process.platform === 'win32') {
        await execFileAsync('taskkill', ['/PID', String(child.pid), '/T', '/F']).catch(() => {});
      } else {
        child.kill('SIGTERM');
      }
    } catch {
      // already gone
    }
  }
}

async function waitFor(url, init, what, timeoutMs = 120_000) {
  const t = Date.now();
  for (;;) {
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(3000) });
      if (res.status < 500) return res;
    } catch {
      // not up yet
    }
    if (deadChild)
      throw new Error(
        `${deadChild} exited while waiting for ${what} (see apps/api/out/e2e/${deadChild}.log)`,
      );
    if (Date.now() - t > timeoutMs)
      throw new Error(`${what} did not start within ${timeoutMs / 1000}s`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (message) => {
  throw new Error(`E2E FAILED: ${message}`);
};
const check = (cond, message) => {
  if (!cond) fail(message);
  log(`  ok  ${message}`);
};

async function ffprobeJson(file) {
  const { stdout } = await execFileAsync(
    'ffprobe',
    ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file],
    {
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  return JSON.parse(stdout);
}

// ------------------------------------------------------------------------------------------------ main

async function main() {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(stateDir, { recursive: true });

  for (const f of [
    join(repo, 'apps', 'render-worker', 'dist', 'serve-cli.js'),
    join(repo, 'apps', 'tts-lambda', 'dist', 'local-server.js'),
    join(repo, 'node_modules', 'wrangler', 'bin', 'wrangler.js'),
  ]) {
    if (!existsSync(f)) fail(`missing ${f} (run npm install and npm run build first)`);
  }

  // secrets
  const secrets = {
    API_KEY: randomBytes(24).toString('hex'),
    ASSET_SIGNING_SECRET: randomBytes(24).toString('hex'),
    TTS_SECRET: randomBytes(24).toString('hex'),
    LOCAL_RENDER_SECRET: randomBytes(24).toString('hex'),
  };
  let createdDevVars = false;
  if (existsSync(devVarsPath)) {
    // keep the developer's own file: read the values we need
    const text = readFileSync(devVarsPath, 'utf8');
    for (const k of Object.keys(secrets)) {
      const m = new RegExp(`^${k}=(.+)$`, 'm').exec(text);
      if (!m) fail(`.dev.vars exists but has no ${k}`);
      secrets[k] = m[1].trim();
    }
  } else {
    writeFileSync(
      devVarsPath,
      Object.entries(secrets)
        .map(([k, v]) => `${k}=${v}`)
        .join('\n') + '\n',
    );
    createdDevVars = true;
  }

  const summary = { startedAt: new Date().toISOString(), timings: {}, files: {} };
  try {
    // 1) emulated D1: apply the migration
    log('applying D1 migration (local, emulated)');
    await execFileAsync(
      process.execPath,
      [
        join(repo, 'node_modules', 'wrangler', 'bin', 'wrangler.js'),
        'd1',
        'migrations',
        'apply',
        'geovideo',
        '--local',
        '--persist-to',
        stateDir,
      ],
      { cwd: apiDir, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } },
    );

    // 2) the three processes
    log('starting TTS local server (Piper), render service (Remotion) and wrangler dev (workerd)');
    start('tts', process.execPath, [join(repo, 'apps', 'tts-lambda', 'dist', 'local-server.js')], {
      cwd: repo,
      env: {
        ...process.env,
        TTS_SECRET: secrets.TTS_SECRET,
        TTS_PORT: String(PORT_TTS),
        TTS_WORK_DIR: join(outDir, 'tts-work'),
      },
    });
    start(
      'render',
      process.execPath,
      [
        join(repo, 'apps', 'render-worker', 'dist', 'serve-cli.js'),
        '--port',
        String(PORT_RENDER),
        '--out-dir',
        join(outDir, 'render'),
      ],
      {
        cwd: join(repo, 'apps', 'render-worker'),
        env: { ...process.env, RENDER_SERVICE_SECRET: secrets.LOCAL_RENDER_SECRET },
      },
    );
    const vars = {
      PUBLIC_BASE_URL: API,
      RENDER_BACKEND: 'local',
      TTS_STORE: 'inline',
      TTS_URL: `http://127.0.0.1:${PORT_TTS}/`,
      LOCAL_RENDER_URL: `http://127.0.0.1:${PORT_RENDER}`,
      POLL_SECONDS: '2',
      CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
    };
    start(
      'wrangler',
      process.execPath,
      [
        join(repo, 'node_modules', 'wrangler', 'bin', 'wrangler.js'),
        'dev',
        '--local',
        '--ip',
        '127.0.0.1',
        '--port',
        String(PORT_API),
        '--persist-to',
        stateDir,
        ...Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`]),
      ],
      { cwd: apiDir, env: { ...process.env, WRANGLER_SEND_METRICS: 'false', NO_COLOR: '1' } },
    );
    await waitFor(`${API}/health`, {}, 'wrangler dev');
    await waitFor(
      `http://127.0.0.1:${PORT_RENDER}/health`,
      { headers: { 'x-geovideo-secret': secrets.LOCAL_RENDER_SECRET } },
      'render service',
    );
    log('all three are up');

    const auth = { authorization: `Bearer ${secrets.API_KEY}` };
    const api = async (method, path, body, headers = auth) => {
      const res = await fetch(`${API}${path}`, {
        method,
        headers: {
          ...(body !== undefined && !(body instanceof Uint8Array)
            ? { 'content-type': 'application/json' }
            : {}),
          ...headers,
        },
        body:
          body === undefined ? undefined : body instanceof Uint8Array ? body : JSON.stringify(body),
      });
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        // not JSON
      }
      return { status: res.status, json, text, headers: res.headers };
    };

    // 3) auth
    log('auth');
    const noKey = await api('GET', '/projects', undefined, {});
    check(
      noKey.status === 401 && noKey.json?.error?.code === 'unauthorized',
      `GET /projects without key -> 401 (${noKey.json?.error?.message})`,
    );
    const badKey = await api('GET', '/projects', undefined, {
      authorization: 'Bearer wrong-key-0123456789abcdef',
    });
    check(badKey.status === 401, 'GET /projects with a wrong key -> 401');
    const health = await api('GET', '/health', undefined, {});
    check(health.status === 200 && health.json?.ok === true, 'GET /health is public');
    const healthAuth = await api('GET', '/health');
    check(
      healthAuth.json?.renderBackends?.includes('local') && healthAuth.json?.tts === true,
      `GET /health with key shows backends ${JSON.stringify(healthAuth.json?.renderBackends)} tts=${healthAuth.json?.tts}`,
    );

    // 4) project from the example spec
    log('project + asset');
    const example = JSON.parse(
      readFileSync(
        join(repo, 'packages', 'scene-spec', 'src', 'examples', 'can-ho-mau.json'),
        'utf8',
      ),
    );
    const created = await api('POST', '/projects', {
      id: 'e2e-sakura',
      name: 'E2E Sakura Riverside',
      spec: example,
    });
    check(created.status === 201, `POST /projects -> 201 (${created.status})`);

    // 5) upload an image (a sample SVG drawn for the repo), reference it from the spec
    const svg = readFileSync(join(repo, 'apps', 'studio', 'public', 'sample', 'phong-khach.svg'));
    const up = await api(
      'POST',
      '/projects/e2e-sakura/assets?name=phong-khach-upload.svg',
      new Uint8Array(svg),
      {
        ...auth,
        'content-type': 'image/svg+xml',
        'content-length': String(svg.length),
      },
    );
    check(
      up.status === 201 && up.json.specAsset.url.startsWith('asset:'),
      `POST /projects/:id/assets -> 201, specUrl ${up.json?.specAsset?.url}`,
    );
    const assetId = up.json.asset.id;
    const preview = await fetch(up.json.asset.previewUrl);
    check(
      preview.status === 200 && (await preview.arrayBuffer()).byteLength === svg.length,
      'signed previewUrl serves the upload (no key)',
    );
    const noSig = await fetch(`${API}/assets/${assetId}`);
    check(noSig.status === 401, 'GET /assets/:id without key or signature -> 401');
    const tampered = new URL(up.json.asset.previewUrl);
    tampered.searchParams.set('sig', 'A'.repeat(43));
    check((await fetch(tampered)).status === 403, 'GET /assets/:id with a forged signature -> 403');

    const spec = structuredClone(example);
    spec.assets = spec.assets.map((a) =>
      a.id === 'photo-living' ? { ...a, url: up.json.specAsset.url } : a,
    );
    const put = await api('PUT', '/projects/e2e-sakura', { spec });
    check(
      put.status === 200 && put.json.warnings.length === 0,
      'PUT /projects/:id with the asset: reference -> 200, no warnings',
    );

    // 6) render
    log('render: voice-over Piper, preview720, backend local');
    const tPost = Date.now();
    const started = await api('POST', '/projects/e2e-sakura/renders', {
      voiceover: true,
      voiceProvider: 'piper',
      quality: 'preview720',
      backend: 'local',
    });
    check(
      started.status === 202 && started.json.renderId,
      `POST /projects/:id/renders -> 202 ${started.json?.renderId}`,
    );
    const renderId = started.json.renderId;

    const transitions = [];
    let last = '';
    let render;
    for (;;) {
      const r = await api('GET', `/renders/${renderId}`);
      render = r.json.render;
      const key = `${render.state}`;
      if (key !== last) {
        transitions.push({ state: render.state, atMs: Date.now() - tPost });
        last = key;
        log(`  state -> ${render.state} (${render.stage})`);
      } else if (render.state === 'rendering') {
        process.stdout.write(
          `\r${stamp()}   rendering ${(render.progress * 100).toFixed(0)}% ${render.stage ?? ''}      `,
        );
      }
      if (['done', 'failed', 'cancelled'].includes(render.state)) break;
      if (Date.now() - tPost > RENDER_TIMEOUT_MS) fail('render did not finish in 15 minutes');
      await sleep(1500);
    }
    process.stdout.write('\n');
    if (render.state !== 'done')
      fail(`render ended as ${render.state}: ${JSON.stringify(render.error)}`);
    const totalMs = Date.now() - tPost;
    check(true, `render done in ${(totalMs / 1000).toFixed(1)} s`);
    summary.timings = { totalSec: totalMs / 1000, transitions };

    // 7) download through the API
    log('download');
    const mp4Url = render.outputs.mp4?.url;
    const srtUrl = render.outputs.srt?.url;
    check(Boolean(mp4Url && srtUrl), 'outputs list mp4 + srt download URLs');
    const mp4Res = await fetch(mp4Url);
    const mp4Bytes = new Uint8Array(await mp4Res.arrayBuffer());
    check(
      mp4Res.status === 200 && mp4Res.headers.get('content-type') === 'video/mp4',
      `GET mp4 (signed URL) -> 200 video/mp4, ${(mp4Bytes.length / 1048576).toFixed(1)} MB`,
    );
    check(
      mp4Bytes.length === render.outputs.mp4.sizeBytes,
      'downloaded size equals the size reported by the API',
    );
    const srtRes = await fetch(srtUrl);
    const srt = await srtRes.text();
    check(
      srtRes.status === 200 && /-->/.test(srt) && srt.includes('CC BY 4.0'),
      `GET srt -> 200, ${srt.split('\n\n').length} cues incl. credit line`,
    );
    const viaBearer = await fetch(`${API}/renders/${renderId}/files/video.mp4`, {
      headers: { ...auth, range: 'bytes=0-9' },
    });
    check(viaBearer.status === 206, 'GET mp4 with Bearer key works too');
    await viaBearer.arrayBuffer();
    check(
      (await fetch(`${API}/renders/${renderId}/files/video.mp4`)).status === 401,
      'GET mp4 without key or signature -> 401',
    );
    const forged = new URL(mp4Url);
    forged.searchParams.set('sig', 'B'.repeat(43));
    check((await fetch(forged)).status === 403, 'GET mp4 with a forged signature -> 403');

    // 8) range requests
    log('range requests');
    const r1 = await fetch(mp4Url, { headers: { range: 'bytes=0-1023' } });
    const r1b = new Uint8Array(await r1.arrayBuffer());
    check(
      r1.status === 206 &&
        r1.headers.get('content-range') === `bytes 0-1023/${mp4Bytes.length}` &&
        r1b.length === 1024,
      'bytes=0-1023 -> 206 with Content-Range',
    );
    check(
      r1b.every((b, i) => b === mp4Bytes[i]),
      'range bytes equal the file prefix',
    );
    const mid = Math.floor(mp4Bytes.length / 2);
    const r2 = await fetch(mp4Url, { headers: { range: `bytes=${mid}-${mid + 99}` } });
    const r2b = new Uint8Array(await r2.arrayBuffer());
    check(
      r2.status === 206 && r2b.length === 100 && r2b.every((b, i) => b === mp4Bytes[mid + i]),
      'a middle range returns exactly those bytes',
    );
    const r3 = await fetch(mp4Url, { headers: { range: 'bytes=-100' } });
    check(
      r3.status === 206 && (await r3.arrayBuffer()).byteLength === 100,
      'suffix range bytes=-100 -> 206, 100 bytes',
    );
    const r4 = await fetch(mp4Url, { headers: { range: `bytes=${mp4Bytes.length + 10}-` } });
    check(r4.status === 416, 'range past the end -> 416');
    const head = await fetch(mp4Url, { method: 'HEAD' });
    check(
      head.status === 200 &&
        head.headers.get('accept-ranges') === 'bytes' &&
        Number(head.headers.get('content-length')) === mp4Bytes.length,
      'HEAD -> Accept-Ranges + Content-Length',
    );

    // 9) ffprobe the result
    log('ffprobe');
    const mp4Path = join(outDir, 'e2e-sakura.mp4');
    writeFileSync(mp4Path, mp4Bytes);
    writeFileSync(join(outDir, 'e2e-sakura.srt'), srt);
    const probe = await ffprobeJson(mp4Path);
    const video = probe.streams.find((s) => s.codec_type === 'video');
    const audio = probe.streams.find((s) => s.codec_type === 'audio');
    const duration = Number(probe.format.duration);
    check(
      video && Math.min(video.width, video.height) === 720,
      `video ${video?.width}x${video?.height} (720p)`,
    );
    check(Boolean(audio), `audio stream present (${audio?.codec_name})`);
    check(duration > 50 && duration < 62, `duration ${duration.toFixed(1)} s (expected about 56)`);
    check(
      Math.abs(duration - Number(render.info?.durationSec ?? duration)) < 1,
      'API info.durationSec matches ffprobe',
    );
    summary.files = {
      mp4Bytes: mp4Bytes.length,
      srtBytes: srt.length,
      width: video.width,
      height: video.height,
      durationSec: duration,
      audio: audio.codec_name,
      srtCues: srt.trim().split(/\n\n+/).length,
    };

    // 10) a second render, cancelled while it runs
    log('cancel');
    const second = await api('POST', '/projects/e2e-sakura/renders', {
      voiceover: false,
      quality: 'preview720',
      backend: 'local',
    });
    const id2 = second.json.renderId;
    for (let i = 0; i < 40; i++) {
      const s = (await api('GET', `/renders/${id2}`)).json.render;
      if (s.state === 'rendering') break;
      await sleep(500);
    }
    const cancelled = await api('POST', `/renders/${id2}/cancel`);
    check(cancelled.status === 202, 'POST /renders/:id/cancel -> 202');
    let finalState = '';
    for (let i = 0; i < 60; i++) {
      finalState = (await api('GET', `/renders/${id2}`)).json.render.state;
      if (['cancelled', 'done', 'failed'].includes(finalState)) break;
      await sleep(1000);
    }
    check(finalState === 'cancelled', `second render ends as cancelled (${finalState})`);
    const again = await api('POST', `/renders/${id2}/cancel`);
    check(again.status === 409, 'cancelling a finished render -> 409');

    summary.ok = true;
    writeFileSync(join(outDir, 'summary.json'), JSON.stringify(summary, null, 2));
    log('ALL CHECKS PASSED');
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await stopAll();
    if (createdDevVars) rmSync(devVarsPath, { force: true });
  }
}

main().then(
  () => process.exit(0),
  async (error) => {
    console.error(`\n${error.message}`);
    await stopAll();
    process.exit(1);
  },
);
