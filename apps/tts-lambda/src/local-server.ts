import { createServer } from 'node:http';
import type { IncomingMessage } from 'node:http';
import { handleHttp, depsFromEnv } from './handler.js';

const MAX_BODY = 4 * 1024 * 1024;

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    total += (chunk as Buffer).length;
    if (total > MAX_BODY) throw new Error('body too large');
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Local TTS server (`npm run serve -w @geovideo/tts-lambda`): the same handler as the Lambda behind
 * 127.0.0.1, with Piper from tools/piper (Windows or Linux) and clips returned inline.
 * Environment: TTS_SECRET (required, >= 16 chars), TTS_PORT (default 8792), TTS_WORK_DIR, FPT_AI_API_KEY.
 */
async function main(): Promise<void> {
  const secret = process.env['TTS_SECRET'] ?? '';
  if (secret.length < 16) {
    console.error('Error: set TTS_SECRET (>= 16 characters, equal to TTS_SECRET of the Worker).');
    process.exit(1);
  }
  const port = Number(process.env['TTS_PORT'] ?? 8792);
  const deps = depsFromEnv({
    ...process.env,
    TTS_WORK_DIR: process.env['TTS_WORK_DIR'] ?? 'out/tts-local',
  });
  const server = createServer((req, res) => {
    void (async () => {
      try {
        const host = (req.headers.host ?? '').replace(/:\d+$/, '');
        if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) {
          res.writeHead(403).end();
          return;
        }
        const body = req.method === 'POST' ? await readBody(req) : '';
        const out = await handleHttp(
          {
            method: req.method ?? 'GET',
            headers: Object.fromEntries(
              Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
            ),
            body,
          },
          deps,
          secret,
        );
        const text = JSON.stringify(out.body);
        res.writeHead(out.status, {
          'content-type': 'application/json; charset=utf-8',
          'content-length': Buffer.byteLength(text),
        });
        res.end(text);
      } catch (error) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            error: { code: 'internal_error', message: String(error), retryable: false },
          }),
        );
      }
    })();
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`[tts-local] listening on http://127.0.0.1:${port} (loopback only)`);
  });
}

void main();
