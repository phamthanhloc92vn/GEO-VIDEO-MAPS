#!/usr/bin/env node
// Builds the TTS Lambda deployment package (Node 22, x86_64 Linux).
//
//   npm run build                       (compiles the workspace packages the handler imports)
//   node scripts/package.mjs --piper-dir <dir> --voices-dir <dir> --ffmpeg <file> --ffprobe <file>
//   node scripts/package.mjs --handler-only          (only bundle index.mjs, no binaries: CI / smoke)
//
// The Linux Piper, ffmpeg and the voice model are NOT downloaded by this repo. Put them in folders and
// point the script at them (URLs + hashes: README "Triển khai Cloudflare + Remotion Lambda").
//
// Output (default out/lambda/):
//   stage/index.mjs                         bundled handler (aws4fetch + @geovideo/* inlined)
//   stage/bin/piper/{piper,lib*.so*,espeak-ng-data/}   from --piper-dir (the extracted piper_linux_x86_64.tar.gz "piper" folder)
//   stage/bin/ffmpeg, stage/bin/ffprobe     from --ffmpeg / --ffprobe (static linux-amd64 builds)
//   stage/voices/<voice>.onnx + .onnx.json  from --voices-dir
//   tts-lambda.zip                          the same tree, executables with mode 0755
/* global console, process */
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { zipSync } from 'fflate';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');

/** Known SHA-256 of release files (pinned). `null` = not known yet: the script prints it for pinning. */
export const PINNED = {
  'vi_VN-vais1000-medium.onnx': '0567643f67b8329a46b3f0b549befc58e1e7e21ef558677768068d23a41d8471',
};

function parseArgs(argv) {
  const out = { flags: new Set(), values: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new Error(`Unexpected argument: ${a}`);
    const name = a.slice(2);
    if (['handler-only', 'no-zip', 'help'].includes(name)) out.flags.add(name);
    else out.values[name] = argv[++i];
  }
  return out;
}

const sha256File = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`;

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(p));
    else if (entry.isFile()) files.push(p);
  }
  return files;
}

function need(path, what) {
  if (!path || !existsSync(path)) {
    throw new Error(`Missing ${what}${path ? `: ${path}` : ''}. See --help.`);
  }
  return resolve(path);
}

const HELP = `Usage: node scripts/package.mjs [--out out/lambda] [--no-zip]
         (--handler-only | --piper-dir DIR --voices-dir DIR --ffmpeg FILE --ffprobe FILE)`;

export async function main(argv) {
  const { flags, values } = parseArgs(argv);
  if (flags.has('help')) return console.log(HELP);
  const outDir = resolve(values.out ?? join(root, 'out', 'lambda'));
  const stage = join(outDir, 'stage');
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });

  // 1) handler bundle
  await build({
    entryPoints: [join(root, 'src', 'handler.ts')],
    outfile: join(stage, 'index.mjs'),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    minify: false,
    sourcemap: false,
    legalComments: 'none',
    // some bundled CommonJS code calls require('node:...')
    banner: {
      js: "import { createRequire as __geoCreateRequire } from 'node:module';\nconst require = __geoCreateRequire(import.meta.url);",
    },
    logLevel: 'warning',
  });
  console.log(
    `handler: ${mb(statSync(join(stage, 'index.mjs')).size)} -> ${relative(process.cwd(), join(stage, 'index.mjs'))}`,
  );

  const hashes = [];
  const executables = new Set();
  if (!flags.has('handler-only')) {
    // 2) Piper (binary + shared libs + espeak-ng-data)
    const piperDir = need(
      values['piper-dir'],
      'folder of the extracted Piper release (--piper-dir)',
    );
    if (!existsSync(join(piperDir, 'piper'))) {
      throw new Error(`--piper-dir ${piperDir} has no "piper" executable (Linux build expected).`);
    }
    cpSync(piperDir, join(stage, 'bin', 'piper'), { recursive: true });
    executables.add('bin/piper/piper');
    // 3) voices
    const voicesDir = need(values['voices-dir'], 'folder with the voice model (--voices-dir)');
    const voiceFiles = readdirSync(voicesDir).filter((f) => /\.onnx(\.json)?$/.test(f));
    if (!voiceFiles.some((f) => f.endsWith('.onnx')))
      throw new Error(`No .onnx voice in ${voicesDir}`);
    for (const f of voiceFiles) {
      cpSync(join(voicesDir, f), join(stage, 'voices', f));
      if (f.endsWith('.onnx')) hashes.push({ file: f, sha256: sha256File(join(voicesDir, f)) });
    }
    // 4) ffmpeg / ffprobe
    for (const [flag, name] of [
      ['ffmpeg', 'ffmpeg'],
      ['ffprobe', 'ffprobe'],
    ]) {
      const src = need(values[flag], `${name} binary (--${flag})`);
      mkdirSync(join(stage, 'bin'), { recursive: true });
      cpSync(src, join(stage, 'bin', name));
      executables.add(`bin/${name}`);
    }
    for (const f of [join(piperDir, 'piper'), values.ffmpeg, values.ffprobe]) {
      hashes.push({ file: basename(f), sha256: sha256File(f) });
    }
  }

  // 5) verify against pinned hashes, print the rest for pinning
  for (const h of hashes) {
    const pinned = PINNED[h.file];
    const status =
      pinned === undefined
        ? 'NOT PINNED (record this value)'
        : pinned === h.sha256
          ? 'OK'
          : 'MISMATCH';
    console.log(`sha256 ${h.file}: ${h.sha256}  ${status}`);
    if (status === 'MISMATCH')
      throw new Error(`SHA-256 of ${h.file} does not match the pinned value.`);
  }

  const files = walk(stage);
  const total = files.reduce((n, f) => n + statSync(f).size, 0);
  writeFileSync(
    join(outDir, 'ENV.txt'),
    [
      '# Environment variables of the TTS Lambda (Configuration -> Environment variables)',
      'TTS_SECRET=<same value as `wrangler secret put TTS_SECRET`>',
      'R2_ENDPOINT=https://<ACCOUNT_ID>.r2.cloudflarestorage.com',
      'R2_BUCKET_NAME=<bucket>',
      'R2_ACCESS_KEY_ID=<R2 API token: Object Read & Write>',
      'R2_SECRET_ACCESS_KEY=<...>',
      'PIPER_PATH=/var/task/bin/piper/piper',
      'PIPER_MODEL=/var/task/voices/vi_VN-vais1000-medium.onnx',
      'PIPER_CONFIG=/var/task/voices/vi_VN-vais1000-medium.compat.onnx.json',
      'FFMPEG_PATH=/var/task/bin/ffmpeg',
      'FFPROBE_PATH=/var/task/bin/ffprobe',
      'FPT_AI_API_KEY=<optional, only for FPT.AI voices>',
      '',
    ].join('\n'),
  );
  console.log(`stage: ${files.length} files, ${mb(total)} unzipped (Lambda limit 250 MB)`);
  if (total > 250 * 1024 * 1024)
    console.warn('WARNING: more than 250 MB unzipped; use a container image instead.');

  if (flags.has('no-zip')) return;
  // 6) zip (executables keep mode 0755, files 0644; os=3 marks the Unix attribute format)
  const entries = {};
  for (const f of files) {
    const rel = relative(stage, f).split('\\').join('/');
    const mode =
      executables.has(rel) ||
      (rel.startsWith('bin/piper/') && /(^|\/)(piper|[^/]*\.so[^/]*)$/.test(rel))
        ? 0o755
        : 0o644;
    entries[rel] = [
      readFileSync(f),
      { attrs: ((0o100000 | mode) << 16) >>> 0, os: 3, level: rel.endsWith('.onnx') ? 1 : 6 },
    ];
  }
  const zip = zipSync(entries);
  const zipPath = join(outDir, 'tts-lambda.zip');
  writeFileSync(zipPath, zip);
  console.log(`zip: ${mb(zip.length)} -> ${relative(process.cwd(), zipPath)}`);
  if (zip.length > 50 * 1024 * 1024) {
    console.warn(
      'NOTE: zip > 50 MB: upload it to S3 and use `aws lambda update-function-code --s3-bucket ... --s3-key ...`.',
    );
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`Error: ${error.message}`);
    process.exit(1);
  });
}
