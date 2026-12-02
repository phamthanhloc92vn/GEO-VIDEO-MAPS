// Smoke test of the BUILT MCP server over real stdio (NOT part of `npm test`).
// Needs: `npm run build`, Internet (map tiles, fonts), ffmpeg/ffprobe, Piper (`npm run setup:piper`).
// Usage: npm run smoke -w @geovideo/mcp-server        (takes a few minutes: it renders a real video)
/* global console, process, setTimeout, Buffer */
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const execFileAsync = promisify(execFile);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const serverJs = join(root, 'dist', 'index.js');
const outDir = join(root, 'out');
const workspace = join(outDir, 'smoke-workspace');

let failed = false;
const t0 = Date.now();
const stamp = () => `${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s`;
function check(label, ok, detail = '') {
  console.log(`${stamp()}  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `: ${detail}` : ''}`);
  if (!ok) failed = true;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const textOf = (res) =>
  res.content
    .filter((c) => c.type === 'text')
    .map((c) => c.text)
    .join('\n');

if (!existsSync(serverJs)) {
  console.error(`Missing ${serverJs}. Run "npm run build" first.`);
  process.exit(1);
}
rmSync(workspace, { recursive: true, force: true });
mkdirSync(workspace, { recursive: true });

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [serverJs],
  env: { ...process.env, GEOVIDEO_WORKSPACE: workspace },
  stderr: 'pipe',
});
const stderrLines = [];
transport.stderr?.on('data', (chunk) =>
  stderrLines.push(...String(chunk).split(/\r?\n/).filter(Boolean)),
);

const client = new Client({ name: 'geovideo-smoke', version: '0.0.0' });
// Anything on the server's stdout that is not a JSON-RPC message ends up here.
let protocolErrors = 0;
client.onerror = (error) => {
  protocolErrors++;
  console.log(`  protocol error: ${error.message}`);
};

async function call(name, args = {}) {
  const started = Date.now();
  const res = await client.callTool({ name, arguments: args }, undefined, { timeout: 10 * 60_000 });
  return { res, ms: Date.now() - started };
}

/** Width / height of a JPEG or PNG buffer. */
function imageSize(buf) {
  if (buf[0] === 0x89 && buf[1] === 0x50)
    return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xff) break;
    const marker = buf[i + 1];
    const len = buf.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xc3)
      return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return { w: 0, h: 0 };
}

try {
  await client.connect(transport);
  check('connected', true, `server ${JSON.stringify(client.getServerVersion())}`);

  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name);
  check('listTools', names.length >= 12, `${names.length} tools: ${names.join(', ')}`);

  const guide = await call('get_authoring_guide');
  check(
    'get_authoring_guide',
    !guide.res.isError && guide.res.structuredContent.guide.includes('globe_zoom_in'),
    `${guide.res.structuredContent.guide.length} chars, ${guide.ms} ms`,
  );
  console.log(`         voices: ${JSON.stringify(guide.res.structuredContent.voices.piper)}`);

  const ex = await call('get_example', { parts: ['spec'] });
  const spec = ex.res.structuredContent.spec;
  check('get_example', !ex.res.isError && spec.version === '1', `${spec.scenes.length} scenes`);

  const val = await call('validate_spec', { spec });
  const v = val.res.structuredContent;
  check(
    'validate_spec(example)',
    v.valid === true && v.assetIssues.length === 0,
    `${v.timeline.sceneCount} scenes, ${v.timeline.totalSec}s, ${val.ms} ms`,
  );

  const prev = await call('preview_frame', {
    spec,
    sceneId: 'connectivity',
    fraction: 0.6,
    width: 1024,
  });
  const image = prev.res.content.find((c) => c.type === 'image');
  check(
    'preview_frame returns an image block',
    !prev.res.isError && !!image,
    textOf(prev.res).split('\n')[0],
  );
  if (image) {
    const bytes = Buffer.from(image.data, 'base64');
    const size = imageSize(bytes);
    const file = join(outDir, `smoke-preview.${image.mimeType === 'image/png' ? 'png' : 'jpg'}`);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(file, bytes);
    check(
      'preview image <= 1280 px wide',
      size.w > 0 && size.w <= 1280,
      `${size.w}x${size.h}, ${(bytes.length / 1024).toFixed(0)} KB, ${image.mimeType}, ${prev.ms} ms -> ${file}`,
    );
  }

  const started = Date.now();
  const start = await call('render_video', {
    spec,
    quality: 'preview720',
    voiceover: true,
    projectId: 'smoke',
  });
  check(
    'render_video returns a job immediately',
    !start.res.isError && !!start.res.structuredContent?.jobId,
    `${start.ms} ms: ${textOf(start.res).split('\n')[0]}`,
  );
  const jobId = start.res.structuredContent?.jobId;

  let status;
  let lastState = '';
  const states = new Set();
  const deadline = Date.now() + 10 * 60_000;
  while (jobId && Date.now() < deadline) {
    status = (await call('get_render_status', { jobId })).res.structuredContent;
    states.add(status.state);
    const line = `${status.state} ${Math.round(status.progressPct)}%${status.etaSec != null ? ` ETA ${status.etaSec}s` : ''}${status.message ? ` (${status.message})` : ''}`;
    if (
      line !== lastState &&
      (status.state !== 'rendering' || Math.round(status.progressPct) % 10 === 0)
    )
      console.log(`${stamp()}         ${line}`);
    lastState = line;
    if (['done', 'failed', 'cancelled'].includes(status.state)) break;
    await sleep(2000);
  }
  const renderSec = (Date.now() - started) / 1000;
  check(
    'job reaches done',
    status?.state === 'done',
    status?.state === 'failed'
      ? status.error
      : `${renderSec.toFixed(1)} s, states seen: ${[...states].join(' > ')}`,
  );

  if (status?.state === 'done') {
    console.log(`         outputs: ${JSON.stringify(status.outputsAbsolute)}`);
    for (const w of status.warnings) console.log(`         note: ${w}`);
    const mp4 = status.outputsAbsolute.mp4;
    const { stdout } = await execFileAsync('ffprobe', [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_streams',
      '-show_format',
      mp4,
    ]);
    const probe = JSON.parse(stdout);
    const video = probe.streams.find((s) => s.codec_type === 'video');
    const audio = probe.streams.find((s) => s.codec_type === 'audio');
    const duration = Number(probe.format.duration);
    check(
      'ffprobe: 1280x720 H.264',
      video?.codec_name === 'h264' && video.width === 1280 && video.height === 720,
      `${video?.codec_name} ${video?.width}x${video?.height} @ ${video?.avg_frame_rate}`,
    );
    check(
      'ffprobe: has audio',
      !!audio,
      audio ? `${audio.codec_name} ${audio.sample_rate} Hz` : 'no audio stream',
    );
    check(
      'ffprobe: duration >= scripted length',
      duration >= v.timeline.totalSec - 1,
      `${duration.toFixed(2)} s (spec ${v.timeline.totalSec} s, voice-over may stretch scenes)`,
    );
    check(
      'size reported',
      status.sizeBytes === statSync(mp4).size,
      `${(status.sizeBytes / 1024 / 1024).toFixed(2)} MB`,
    );
    check(
      'srt written',
      !!status.outputsAbsolute.srt && existsSync(status.outputsAbsolute.srt),
      status.outputsAbsolute.srt ?? 'none',
    );
  }

  const proj = await call('get_project', { projectId: 'smoke' });
  check(
    'get_project lists the render',
    proj.res.structuredContent?.renders?.length === 1,
    `${proj.res.structuredContent?.renders?.length} render(s)`,
  );
} catch (error) {
  check(
    'smoke run',
    false,
    error instanceof Error ? (error.stack ?? error.message) : String(error),
  );
} finally {
  await client.close().catch(() => {});
}

check(
  'stdout carried only protocol messages',
  protocolErrors === 0,
  `${protocolErrors} stray/invalid message(s)`,
);
console.log(`\nserver stderr: ${stderrLines.length} line(s); first lines:`);
for (const line of stderrLines.slice(0, 6)) console.log(`  ${line}`);
console.log(
  `\n${failed ? 'SMOKE FAILED' : 'SMOKE OK'} in ${((Date.now() - t0) / 1000).toFixed(1)} s`,
);
process.exit(failed ? 1 : 0);
