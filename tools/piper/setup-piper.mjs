#!/usr/bin/env node
// Sets up Piper TTS (https://github.com/rhasspy/piper, MIT, archived) and the Vietnamese voice
// vi_VN-vais1000-medium (dataset VAIS-1000, CC BY 4.0 -> attribution required) under tools/piper/.
//
//   npm run setup:piper             verify, download what is missing, extract, build compat config
//   npm run setup:piper -- --no-download   never touch the network (fails if something is missing)
//
// Idempotent: files that exist and verify are left alone; nothing is downloaded when present.
// TESTED ON WINDOWS x64 ONLY. The Linux/macOS asset names below follow the release page naming but
// were not run here; their archives have no pinned checksum in this script (size/sha are only
// pinned for the Windows zip).
/* global console, process, fetch */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const VOICES_DIR = join(here, 'voices');
const PIPER_DIR = join(here, 'piper');

export const PIPER_RELEASE = '2023.11.14-2';
const RELEASE_URL = `https://github.com/rhasspy/piper/releases/download/${PIPER_RELEASE}`;

/** Release assets by `${process.platform}-${process.arch}`. Only the windows one is pinned+tested. */
const ASSETS = {
  'win32-x64': {
    file: 'piper_windows_amd64.zip',
    size: 22_477_236,
    sha256: 'f3c58906402b24f3a96d92145f58acba6d86c9b5db896d207f78dc80811efcea',
    binary: 'piper.exe',
  },
  'linux-x64': { file: 'piper_linux_x86_64.tar.gz', binary: 'piper' },
  'linux-arm64': { file: 'piper_linux_aarch64.tar.gz', binary: 'piper' },
  'linux-arm': { file: 'piper_linux_armv7l.tar.gz', binary: 'piper' },
  'darwin-x64': { file: 'piper_macos_x64.tar.gz', binary: 'piper' },
  'darwin-arm64': { file: 'piper_macos_aarch64.tar.gz', binary: 'piper' },
};

const VOICE = 'vi_VN-vais1000-medium';
const HF_BASE = 'https://huggingface.co/rhasspy/piper-voices/resolve/main/vi/vi_VN/vais1000/medium';
const VOICE_ONNX = {
  file: `${VOICE}.onnx`,
  url: `${HF_BASE}/${VOICE}.onnx`,
  size: 63_221_984,
  sha256: '0567643f67b8329a46b3f0b549befc58e1e7e21ef558677768068d23a41d8471',
};
const VOICE_JSON = { file: `${VOICE}.onnx.json`, url: `${HF_BASE}/${VOICE}.onnx.json` };
const COMPAT_JSON = `${VOICE}.compat.onnx.json`;

const noDownload = process.argv.includes('--no-download');

function log(message) {
  console.log(`[setup:piper] ${message}`);
}

async function sha256Of(path) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}

async function download(url, dest) {
  if (noDownload) throw new Error(`Thiếu ${dest} và đang bật --no-download (cần tải ${url})`);
  log(`Tải ${url}`);
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`Tải thất bại (${res.status}): ${url}`);
  mkdirSync(dirname(dest), { recursive: true });
  const tmp = `${dest}.part`;
  await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp));
  await rename(tmp, dest);
}

/** Ensures `dest` exists and (when known) matches size + sha256; downloads it if missing. */
async function ensureFile({ dest, url, size, sha256 }) {
  if (!existsSync(dest)) await download(url, dest);
  if (size !== undefined) {
    const { size: actual } = await stat(dest);
    if (actual !== size) throw new Error(`${dest}: kích thước ${actual}, cần ${size}`);
  }
  if (sha256) {
    const actual = await sha256Of(dest);
    if (actual !== sha256) throw new Error(`${dest}: sha256 ${actual}, cần ${sha256}`);
    log(`OK sha256 ${dest}`);
  }
}

function extract(archive, destDir) {
  mkdirSync(destDir, { recursive: true });
  // bsdtar (Windows 10+, macOS) and GNU tar both handle .tar.gz; bsdtar also handles .zip.
  const args = archive.endsWith('.zip') ? ['-xf', archive] : ['-xzf', archive];
  const res = spawnSync('tar', [...args, '-C', destDir], { stdio: 'inherit' });
  if (res.status !== 0) throw new Error(`Giải nén ${archive} thất bại (tar exit ${res.status})`);
}

/**
 * The HF config of this voice comes from piper 1.5 and lists multi-codepoint phoneme keys
 * (aɪ, aʊ, ɔɪ, eɪ, oʊ) that the 2023.11.14-2 binary rejects ("is not a single codepoint").
 * The compat config is the same JSON without those keys (the Vietnamese voice does not use them).
 */
export function makeCompatConfig(config) {
  const out = structuredClone(config);
  const removed = [];
  for (const key of Object.keys(out.phoneme_id_map ?? {})) {
    if ([...key].length > 1) {
      delete out.phoneme_id_map[key];
      removed.push(key);
    }
  }
  return { config: out, removed };
}

async function main() {
  const platformKey = `${process.platform}-${process.arch}`;
  const asset = ASSETS[platformKey];
  if (!asset) throw new Error(`Không có bản Piper cho nền tảng ${platformKey}`);
  if (platformKey !== 'win32-x64') {
    log(`Cảnh báo: ${platformKey} chưa được kiểm thử (chỉ Windows x64 đã chạy thật).`);
  }

  // 1. Piper binary
  const binary = join(PIPER_DIR, asset.binary);
  const archive = join(here, asset.file);
  if (existsSync(binary)) {
    log(`Piper đã có: ${binary}`);
    if (existsSync(archive)) {
      await ensureFile({ dest: archive, ...asset, url: `${RELEASE_URL}/${asset.file}` });
    }
  } else {
    await ensureFile({ dest: archive, ...asset, url: `${RELEASE_URL}/${asset.file}` });
    log(`Giải nén ${asset.file}`);
    extract(archive, here);
    if (!existsSync(binary)) throw new Error(`Sau khi giải nén vẫn thiếu ${binary}`);
  }

  // 2. Voice model (+ HF config)
  const onnx = join(VOICES_DIR, VOICE_ONNX.file);
  await ensureFile({ dest: onnx, ...VOICE_ONNX });
  const hfJson = join(VOICES_DIR, VOICE_JSON.file);
  await ensureFile({ dest: hfJson, url: VOICE_JSON.url });

  // 3. Compat config (regenerated every run; cheap and idempotent)
  const { config, removed } = makeCompatConfig(JSON.parse(readFileSync(hfJson, 'utf8')));
  const compat = join(VOICES_DIR, COMPAT_JSON);
  await writeFile(compat, JSON.stringify(config, null, 2) + '\n');
  log(`Cấu hình tương thích: ${compat} (bỏ ${removed.length} khoá: ${removed.join(' ')})`);

  // 4. Smoke test: synthesize one short sentence
  const wav = join(here, '.smoke.wav');
  const res = spawnSync(binary, ['-m', onnx, '-c', compat, '-f', wav], {
    input: 'Xin chào.',
    encoding: 'utf8',
    cwd: PIPER_DIR,
  });
  if (res.status !== 0 || !existsSync(wav)) {
    throw new Error(`Piper chạy thử thất bại (exit ${res.status}): ${res.stderr ?? ''}`);
  }
  const { size } = await stat(wav);
  await rm(wav, { force: true });
  log(`Chạy thử OK (${size} byte WAV). Giấy phép giọng: CC BY 4.0 (VAIS-1000) - cần ghi công.`);
}

try {
  await main();
} catch (error) {
  console.error(`[setup:piper] LỖI: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
