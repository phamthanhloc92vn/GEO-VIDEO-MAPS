import { describe, expect, it } from 'vitest';
import { JobNotFoundError, JobQueue } from '../src/lib.js';
import type { Job, JobResult, JobRunContext } from '../src/lib.js';

const meta = (projectId = 'p') => ({
  projectId,
  quality: 'preview720' as const,
  voiceover: false,
  outputName: 'out',
});
const RESULT: JobResult = {
  outputs: { mp4: 'a.mp4' },
  sizeBytes: 10,
  durationSec: 5,
  width: 1280,
  height: 720,
  fps: 30,
  hasAudio: true,
  warnings: ['note'],
};

function deferred<T = void>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeQueue(runner: (req: string, ctx: JobRunContext) => Promise<JobResult>) {
  let n = 0;
  const saved: Job[] = [];
  const queue = new JobQueue<string>({
    runner,
    newId: () => `job-${++n}`,
    store: { save: async (job) => void saved.push(structuredClone(job)) },
  });
  return { queue, saved };
}

describe('JobQueue state machine', () => {
  it('walks queued -> bundling -> rendering -> encoding -> done with monotonic progress', async () => {
    const gates = [deferred(), deferred(), deferred()];
    const seen: Array<[string, number]> = [];
    const { queue, saved } = makeQueue(async (_req, ctx) => {
      ctx.stage({ stage: 'bundling', progress: 1 });
      await gates[0]!.promise;
      ctx.stage({ stage: 'rendering', progress: 0.5, etaSec: 7, message: 'half' });
      await gates[1]!.promise;
      ctx.stage({ stage: 'bundling', progress: 0 }); // late/backwards update must be ignored
      ctx.stage({ stage: 'encoding', progress: 0.5 });
      await gates[2]!.promise;
      return RESULT;
    });
    const job = queue.enqueue(meta(), 'req');
    expect(job).toMatchObject({ id: 'job-1', state: 'queued', queuePosition: 1, progressPct: 0 });
    await Promise.resolve();
    await Promise.resolve();
    const snap = () => {
      const j = queue.get('job-1');
      seen.push([j.state, j.progressPct]);
      return j;
    };
    expect(snap().state).toBe('bundling');
    gates[0]!.resolve();
    await new Promise((r) => setTimeout(r, 0));
    expect(snap()).toMatchObject({
      state: 'rendering',
      etaSec: 7,
      message: 'half',
      queuePosition: 0,
    });
    expect(queue.get('job-1').progressPct).toBeCloseTo(50, 0);
    gates[1]!.resolve();
    await new Promise((r) => setTimeout(r, 0));
    expect(snap().state).toBe('encoding');
    gates[2]!.resolve();
    await queue.whenIdle();
    const done = queue.get('job-1');
    expect(done).toMatchObject({
      state: 'done',
      progressPct: 100,
      outputs: { mp4: 'a.mp4' },
      sizeBytes: 10,
      width: 1280,
      hasAudio: true,
      error: null,
      etaSec: null,
    });
    expect(done.warnings).toEqual(['note']);
    expect(done.finishedAt).not.toBeNull();
    const pcts = seen.map(([, p]) => p);
    expect([...pcts].sort((a, b) => a - b)).toEqual(pcts);
    // persisted on enqueue, on each state change and at the end
    expect(saved.map((j) => j.state)).toEqual([
      'queued',
      'bundling',
      'rendering',
      'encoding',
      'done',
    ]);
  });

  it('runs one job at a time, in FIFO order', async () => {
    const order: string[] = [];
    let active = 0;
    let maxActive = 0;
    const { queue } = makeQueue(async (req) => {
      active++;
      maxActive = Math.max(maxActive, active);
      order.push(req);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return RESULT;
    });
    queue.enqueue(meta(), 'a');
    queue.enqueue(meta(), 'b');
    const c = queue.enqueue(meta(), 'c');
    expect(c.queuePosition).toBe(3);
    await queue.whenIdle();
    expect(order).toEqual(['a', 'b', 'c']);
    expect(maxActive).toBe(1);
    expect(queue.list().map((j) => j.state)).toEqual(['done', 'done', 'done']);
  });

  it('a failing job ends as failed with its message and does not block the next one', async () => {
    const { queue } = makeQueue(async (req) => {
      if (req === 'bad') throw new Error('Piper chưa cài');
      return RESULT;
    });
    queue.enqueue(meta(), 'bad');
    queue.enqueue(meta(), 'good');
    await queue.whenIdle();
    expect(queue.get('job-1')).toMatchObject({
      state: 'failed',
      error: 'Piper chưa cài',
      outputs: null,
    });
    expect(queue.get('job-2').state).toBe('done');
  });

  it('cancels a queued job without running it', async () => {
    const gate = deferred();
    const ran: string[] = [];
    const { queue } = makeQueue(async (req) => {
      ran.push(req);
      await gate.promise;
      return RESULT;
    });
    queue.enqueue(meta(), 'first');
    queue.enqueue(meta(), 'second');
    expect(queue.cancel('job-2').state).toBe('cancelled');
    gate.resolve();
    await queue.whenIdle();
    expect(ran).toEqual(['first']);
    expect(queue.get('job-1').state).toBe('done');
  });

  it('aborts a running job through its signal and ends cancelled', async () => {
    const { queue } = makeQueue(
      (_req, ctx) =>
        new Promise((_resolve, reject) => {
          ctx.signal.addEventListener('abort', () => reject(new Error('Render cancelled')));
        }),
    );
    queue.enqueue(meta(), 'x');
    await new Promise((r) => setTimeout(r, 0));
    expect(queue.get('job-1').state).toBe('bundling');
    queue.cancel('job-1');
    await queue.whenIdle();
    expect(queue.get('job-1')).toMatchObject({ state: 'cancelled', error: null });
    expect(queue.cancel('job-1').state).toBe('cancelled'); // finished jobs are left alone
  });

  it('unknown ids throw JobNotFoundError', () => {
    const { queue } = makeQueue(async () => RESULT);
    expect(() => queue.get('nope')).toThrow(JobNotFoundError);
    expect(() => queue.cancel('nope')).toThrow(JobNotFoundError);
  });

  it('restore keeps finished jobs and marks in-flight ones failed', () => {
    const { queue, saved } = makeQueue(async () => RESULT);
    const base = queue.enqueue(meta(), 'tmp');
    const finished: Job = {
      ...base,
      id: 'old-done',
      state: 'done',
      outputs: { mp4: 'x.mp4' },
    } as Job;
    const running: Job = { ...base, id: 'old-run', state: 'rendering' } as Job;
    queue.restore([finished, running]);
    expect(queue.get('old-done').state).toBe('done');
    expect(queue.get('old-run')).toMatchObject({ state: 'failed' });
    expect(queue.get('old-run').error).toMatch(/khởi động lại/);
    expect(saved.some((j) => j.id === 'old-run' && j.state === 'failed')).toBe(true);
  });
});
