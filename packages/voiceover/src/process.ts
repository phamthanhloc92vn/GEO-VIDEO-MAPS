import { spawn } from 'node:child_process';
import { VoiceoverError } from './errors.js';

export interface RunOptions {
  /** Written to stdin as UTF-8, then stdin is closed. */
  input?: string;
  /** Kill the process and fail after this long (default 120 s). */
  timeoutMs?: number;
  cwd?: string;
}

export interface RunResult {
  /** Exit code (null when killed by a signal). */
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Runs an executable (never through a shell) and collects its output. Injectable for tests. */
export type CommandRunner = (
  command: string,
  args: readonly string[],
  options?: RunOptions,
) => Promise<RunResult>;

export const DEFAULT_TIMEOUT_MS = 120_000;

/**
 * Default runner: `child_process.spawn` with `shell: false` (arguments are passed as an argv
 * array, so text is never interpreted by a shell), stdin as UTF-8, timeout with kill.
 * Rejects with VoiceoverError('spawn-failed') when the executable cannot start and
 * VoiceoverError('timeout') when it runs too long; a non-zero exit code is NOT an error here
 * (callers inspect `code` and `stderr`).
 */
export const runCommand: CommandRunner = (command, args, options = {}) =>
  new Promise<RunResult>((resolve, reject) => {
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    let child;
    try {
      child = spawn(command, [...args], {
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        ...(options.cwd ? { cwd: options.cwd } : {}),
      });
    } catch (error) {
      reject(new VoiceoverError('spawn-failed', `Không chạy được ${command}`, { cause: error }));
      return;
    }
    const timer = setTimeout(() => {
      child.kill();
      finish(() =>
        reject(new VoiceoverError('timeout', `${command} chạy quá ${timeoutMs / 1000} giây`)),
      );
    }, timeoutMs);
    child.stdout.on('data', (d: Buffer) => out.push(d));
    child.stderr.on('data', (d: Buffer) => err.push(d));
    child.on('error', (error) =>
      finish(() =>
        reject(
          new VoiceoverError('spawn-failed', `Không chạy được ${command}: ${error.message}`, {
            cause: error,
          }),
        ),
      ),
    );
    child.on('close', (code) =>
      finish(() =>
        resolve({
          code,
          stdout: Buffer.concat(out).toString('utf8'),
          stderr: Buffer.concat(err).toString('utf8'),
        }),
      ),
    );
    // EPIPE when the process exits before reading stdin is reported on stdin; the exit code
    // and stderr already tell the story.
    child.stdin.on('error', () => {});
    child.stdin.end(options.input ?? '', 'utf8');
  });
