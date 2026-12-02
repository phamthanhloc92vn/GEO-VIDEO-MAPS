#!/usr/bin/env node
// Runs the REAL Worker (`wrangler dev`, workerd) with RENDER_BACKEND=lambda against a FAKE Lambda
// endpoint on this PC, to prove that `@remotion/lambda/client` loads and works inside workerd:
//   queue consumer -> renderMediaOnLambda (SigV4 Invoke) -> fake Lambda  -> getRenderProgress (status Invoke) -> fake Lambda
// The fake answers the two calls with the JSON shapes Remotion expects. It does NOT render anything, so the
// render ends in `output_missing` (nothing was written to R2); the script stops once the checks are done.
//
// Usage: npm run e2e:lambda-emulated -w @geovideo/api   (needs `npm run build`; no Internet, no AWS)
/* global console, process, fetch, AbortSignal, setTimeout, Buffer */
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const apiDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repo = resolve(apiDir, '..', '..');
const wrangler = join(repo, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const outDir = join(apiDir, 'out', 'lambda-emulated');
const devVarsPath = join(apiDir, '.dev.vars');
const PORT_API = 8788;
const PORT_FAKE = 9911;
const API = `http://127.0.0.1:${PORT_API}`;

const log = (...a) => console.log(...a);
const check = (cond, message) => {
  if (!cond) throw new Error(`CHECK FAILED: ${message}`);
  log(`  ok  ${message}`);
};

// ---- fake Lambda: POST /2015-03-31/functions/<name>/invocations
const invocations = [];
let statusCalls = 0;
const fake = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    invocations.push({ url: req.url, auth: req.headers.authorization ?? '', body });
    let reply;
    if (body.type === 'start') {
      reply = { type: 'success', renderId: 'emuRender1', bucketName: 'remotionlambda-emulated' };
    } else {
      statusCalls++;
      const done = statusCalls >= 3;
      reply = {
        type: 'success',
        done,
        overallProgress: done ? 1 : 0.5,
        fatalErrorEncountered: false,
        errors: [],
        outputSizeInBytes: done ? 1234 : null,
        outKey: 'renders/x/video.mp4',
        outBucket: 'geovideo-files',
      };
    }
    res.writeHead(200, { 'content-type': 'application/json', 'x-amzn-requestid': 'emulated' });
    res.end(JSON.stringify(reply));
  });
});

let child;
async function main() {
  if (!existsSync(wrangler)) throw new Error('run npm install first');
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(join(outDir, 'state'), { recursive: true });
  await new Promise((r) => fake.listen(PORT_FAKE, '127.0.0.1', r));

  const creatingDevVars = !existsSync(devVarsPath);
  if (!creatingDevVars)
    throw new Error(
      'apps/api/.dev.vars exists: move it away for this run (the script writes its own fake one)',
    );
  const apiKey = randomBytes(24).toString('hex');
  writeFileSync(
    devVarsPath,
    [
      `API_KEY=${apiKey}`,
      `ASSET_SIGNING_SECRET=${randomBytes(24).toString('hex')}`,
      'REMOTION_AWS_ACCESS_KEY_ID=AKIAEMULATEDEMULATED',
      'REMOTION_AWS_SECRET_ACCESS_KEY=emulatedemulatedemulatedemulatedemulated',
      'R2_ACCESS_KEY_ID=emulatedr2keyid0123456789',
      'R2_SECRET_ACCESS_KEY=emulatedr2secret0123456789012345678901234',
    ].join('\n') + '\n',
  );
  try {
    const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', NO_COLOR: '1' };
    await execFileAsync(
      process.execPath,
      [
        wrangler,
        'd1',
        'migrations',
        'apply',
        'geovideo',
        '--local',
        '--persist-to',
        join(outDir, 'state'),
      ],
      { cwd: apiDir, env },
    );
    const vars = {
      PUBLIC_BASE_URL: API,
      RENDER_BACKEND: 'lambda',
      POLL_SECONDS: '1',
      AWS_ENDPOINT_URL_LAMBDA: `http://127.0.0.1:${PORT_FAKE}`,
      REMOTION_REGION: 'ap-southeast-1',
      REMOTION_FUNCTION_NAME: 'remotion-render-emulated',
      REMOTION_SERVE_URL: 'https://example.invalid/sites/geovideo/index.html',
      R2_ENDPOINT: 'https://emulated.r2.invalid',
      R2_BUCKET_NAME: 'geovideo-files',
    };
    const logFile = createWriteStream(join(outDir, 'wrangler.log'));
    child = spawn(
      process.execPath,
      [
        wrangler,
        'dev',
        '--local',
        '--ip',
        '127.0.0.1',
        '--port',
        String(PORT_API),
        '--persist-to',
        join(outDir, 'state'),
        ...Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`]),
      ],
      { cwd: apiDir, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
    );
    child.stdout.pipe(logFile);
    child.stderr.pipe(logFile);
    for (let i = 0; ; i++) {
      try {
        if ((await fetch(`${API}/health`, { signal: AbortSignal.timeout(2000) })).ok) break;
      } catch {
        // not yet
      }
      if (i > 120) throw new Error('wrangler dev did not start');
      await new Promise((r) => setTimeout(r, 500));
    }
    const auth = { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' };
    const spec = JSON.parse(
      readFileSync(
        join(repo, 'packages', 'scene-spec', 'src', 'examples', 'can-ho-mau.json'),
        'utf8',
      ),
    );
    await fetch(`${API}/projects`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ id: 'emu', name: 'emu', spec }),
    });
    const started = await (
      await fetch(`${API}/projects/emu/renders`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ voiceover: false, quality: 'preview720' }),
      })
    ).json();
    log(`render ${started.renderId} queued`);

    let render;
    for (let i = 0; i < 60; i++) {
      render = (await (await fetch(`${API}/renders/${started.renderId}`, { headers: auth })).json())
        .render;
      if (statusCalls >= 3 && render.state === 'rendering') break;
      if (render.state === 'failed') break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    log(
      `state=${render.state} progress=${render.progress} lambda=${JSON.stringify(render.lambda)} error=${JSON.stringify(render.error)}`,
    );

    const start = invocations.find((i) => i.body.type === 'start');
    check(
      Boolean(start),
      'workerd -> fake Lambda: renderMediaOnLambda invoked (SigV4 Invoke request)',
    );
    check(
      /^AWS4-HMAC-SHA256 Credential=AKIAEMULATEDEMULATED\/\d{8}\/ap-southeast-1\/lambda\//.test(
        start.auth,
      ),
      'Invoke is signed with the Remotion AWS credentials from the Worker secrets (process.env)',
    );
    check(
      start.url === '/2015-03-31/functions/remotion-render-emulated/invocations',
      `Invoke path ${start.url}`,
    );
    const b = start.body;
    check(
      b.chromiumOptions?.gl === 'swangle' && b.privacy === 'no-acl' && b.codec === 'h264',
      'payload: chromiumOptions.gl=swangle, privacy=no-acl, codec=h264',
    );
    check(
      b.outName?.bucketName === 'geovideo-files' &&
        b.outName?.key === `renders/${started.renderId}/video.mp4`,
      `payload: outName ${JSON.stringify({ bucketName: b.outName?.bucketName, key: b.outName?.key })}`,
    );
    check(
      b.outName?.s3OutputProvider?.endpoint === 'https://emulated.r2.invalid' &&
        b.outName?.s3OutputProvider?.region === 'auto' &&
        b.outName?.s3OutputProvider?.accessKeyId === 'emulatedr2keyid0123456789',
      'payload: outName.s3OutputProvider = R2 endpoint + keys, region auto',
    );
    const input = JSON.parse(b.inputProps.payload);
    check(
      b.inputProps.type === 'payload' &&
        input.spec?.meta?.resolution === '720p' &&
        input.spec.scenes.length === spec.scenes.length,
      'payload: inputProps.spec is the project spec at 720p',
    );
    check(
      b.overwrite === true && b.enableCancellation === true && b.version === '4.0.548',
      'payload: overwrite, enableCancellation, version 4.0.548',
    );
    const statuses = invocations.filter((i) => i.body.type === 'status');
    check(
      statuses.length >= 3 &&
        statuses.every(
          (s) =>
            s.body.renderId === 'emuRender1' && s.body.bucketName === 'remotionlambda-emulated',
        ),
      `getRenderProgress invoked ${statuses.length}x with the Lambda renderId/bucket`,
    );
    check(
      statuses[0].body.s3OutputProvider?.endpoint === 'https://emulated.r2.invalid',
      'status payload carries the same s3OutputProvider',
    );
    check(
      render.lambda?.renderId === 'emuRender1' &&
        render.lambda?.bucket === 'remotionlambda-emulated',
      'D1 stores the Lambda renderId and bucket',
    );
    check(
      render.progress > 0.5,
      `progress mapped from Remotion overallProgress (${render.progress})`,
    );
    log('LAMBDA ADAPTER RUNS IN WORKERD (against an emulated Lambda)');
  } finally {
    if (child) {
      if (process.platform === 'win32')
        await execFileAsync('taskkill', ['/PID', String(child.pid), '/T', '/F']).catch(() => {});
      else child.kill('SIGTERM');
    }
    fake.close();
    rmSync(devVarsPath, { force: true });
  }
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(`\n${error.message}`);
    if (child && process.platform === 'win32')
      execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], () => {});
    rmSync(devVarsPath, { force: true });
    process.exit(1);
  },
);
