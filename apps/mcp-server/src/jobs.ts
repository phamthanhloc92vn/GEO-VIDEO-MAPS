import { randomBytes } from 'node:crypto';

export type JobState =
  'queued' | 'bundling' | 'rendering' | 'encoding' | 'done' | 'failed' | 'cancelled';

export type RunStage = 'bundling' | 'rendering' | 'encoding';

export const TERMINAL_STATES: readonly JobState[] = ['done', 'failed', 'cancelled'];
export const isTerminal = (state: JobState): boolean => TERMINAL_STATES.includes(state);

/** Share of the overall 0-100 % bar that each stage covers. */
const STAGE_RANGE: Record<RunStage, [number, number]> = {
  bundling: [0, 10],
  rendering: [10, 90],
  encoding: [90, 99],
};
const STAGE_RANK: Record<RunStage, number> = { bundling: 0, rendering: 1, encoding: 2 };

export interface JobOutputs {
  /** Workspace-relative paths (forward slashes). */
  mp4: string;
  srt?: string;
  /** 720p copy of a full-quality render (absent for preview720 renders, which already are 720p). */
  preview720?: string;
}

export interface Job {
  id: string;
  projectId: string;
  state: JobState;
  /** 0-100 over the whole job. */
  progressPct: number;
  etaSec: number | null;
  /** What is happening now (voice-over, bundling, ...), human readable. */
  message: string | null;
  quality: 'preview720' | 'full';
  voiceover: boolean;
  outputName: string;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  outputs: JobOutputs | null;
  sizeBytes: number | null;
  durationSec: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  hasAudio: boolean | null;
  warnings: string[];
  error: string | null;
}

export interface JobView extends Job {
  /** 1 = next to run; 0 when not queued. */
  queuePosition: number;
}

export interface JobMeta {
  projectId: string;
  quality: Job['quality'];
  voiceover: boolean;
  outputName: string;
}

export interface StageUpdate {
  stage: RunStage;
  /** 0..1 inside the stage. */
  progress?: number;
  etaSec?: number | undefined;
  message?: string | undefined;
}

export interface JobRunContext {
  jobId: string;
  stage(update: StageUpdate): void;
  warn(message: string): void;
  signal: AbortSignal;
}

export interface JobResult {
  outputs: JobOutputs;
  sizeBytes: number;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  hasAudio?: boolean;
  warnings?: string[];
}

export type JobRunner<Req> = (request: Req, ctx: JobRunContext) => Promise<JobResult>;

export interface JobStore {
  save(job: Job): Promise<void>;
}

export interface JobQueueOptions<Req> {
  runner: JobRunner<Req>;
  store?: JobStore;
  now?: () => Date;
  newId?: () => string;
  /** Diagnostics; the server wires this to stderr. */
  log?: (message: string) => void;
}

export class JobNotFoundError extends Error {
  constructor(id: string) {
    super(`Không có job "${id}". Dùng get_project / list_projects để xem các lần render đã lưu.`);
    this.name = 'JobNotFoundError';
  }
}

interface Entry<Req> {
  job: Job;
  request: Req;
  controller: AbortController;
}

/**
 * FIFO render queue, one job at a time (a render saturates CPU, GPU and the network).
 * State machine: queued -> bundling -> rendering -> encoding -> done, or -> failed / cancelled
 * from any non-final state. Stages only move forward.
 */
export class JobQueue<Req> {
  private readonly entries = new Map<string, Entry<Req>>();
  private readonly waiting: string[] = [];
  private running: string | null = null;
  private idleWaiters: Array<() => void> = [];
  private readonly now: () => Date;
  private readonly newId: () => string;
  private readonly log: (message: string) => void;

  constructor(private readonly options: JobQueueOptions<Req>) {
    this.now = options.now ?? (() => new Date());
    this.newId =
      options.newId ?? (() => `r-${Date.now().toString(36)}-${randomBytes(2).toString('hex')}`);
    this.log = options.log ?? (() => {});
  }

  enqueue(meta: JobMeta, request: Req): JobView {
    const id = this.newId();
    const job: Job = {
      id,
      ...meta,
      state: 'queued',
      progressPct: 0,
      etaSec: null,
      message: 'Đang chờ trong hàng đợi',
      createdAt: this.now().toISOString(),
      startedAt: null,
      finishedAt: null,
      outputs: null,
      sizeBytes: null,
      durationSec: null,
      width: null,
      height: null,
      fps: null,
      hasAudio: null,
      warnings: [],
      error: null,
    };
    this.entries.set(id, { job, request, controller: new AbortController() });
    this.waiting.push(id);
    this.persist(job);
    queueMicrotask(() => this.pump());
    return this.view(job);
  }

  /** Jobs saved by an earlier server process. In-flight ones can never finish: mark them failed. */
  restore(jobs: readonly Job[]): void {
    for (const saved of jobs) {
      if (this.entries.has(saved.id)) continue;
      const job: Job = { ...saved };
      if (!isTerminal(job.state)) {
        job.state = 'failed';
        job.error = 'Server đã khởi động lại khi job đang chạy; hãy gọi render_video lại.';
        job.finishedAt = this.now().toISOString();
        job.etaSec = null;
        this.persist(job);
      }
      this.entries.set(job.id, {
        job,
        request: undefined as Req,
        controller: new AbortController(),
      });
    }
  }

  get(id: string): JobView {
    const entry = this.entries.get(id);
    if (!entry) throw new JobNotFoundError(id);
    return this.view(entry.job);
  }

  list(): JobView[] {
    return [...this.entries.values()]
      .map((e) => this.view(e.job))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /** Cancels a queued job at once, or aborts the running one (it ends as "cancelled"). */
  cancel(id: string): JobView {
    const entry = this.entries.get(id);
    if (!entry) throw new JobNotFoundError(id);
    const { job } = entry;
    if (isTerminal(job.state)) return this.view(job);
    if (job.state === 'queued') {
      this.waiting.splice(this.waiting.indexOf(id), 1);
      this.finish(job, 'cancelled', 'Đã huỷ khi đang chờ');
      this.settle();
    } else {
      job.message = 'Đang huỷ...';
      entry.controller.abort();
    }
    return this.view(job);
  }

  /** Resolves when nothing is queued or running (tests). */
  whenIdle(): Promise<void> {
    if (this.running === null && this.waiting.length === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  private view(job: Job): JobView {
    const idx = this.waiting.indexOf(job.id);
    return { ...job, warnings: [...job.warnings], queuePosition: idx >= 0 ? idx + 1 : 0 };
  }

  private persist(job: Job): void {
    const store = this.options.store;
    if (!store) return;
    store.save({ ...job }).catch((error: unknown) => {
      this.log(
        `Không ghi được job ${job.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
  }

  private pump(): void {
    if (this.running !== null) return;
    const id = this.waiting.shift();
    if (id === undefined) {
      this.settle();
      return;
    }
    const entry = this.entries.get(id);
    if (!entry) return this.pump();
    this.running = id;
    void this.run(entry).finally(() => {
      this.running = null;
      this.pump();
    });
  }

  private settle(): void {
    if (this.running !== null || this.waiting.length > 0) return;
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    for (const w of waiters) w();
  }

  private async run(entry: Entry<Req>): Promise<void> {
    const { job, controller } = entry;
    job.startedAt = this.now().toISOString();
    this.enterStage(job, {
      stage: 'bundling',
      progress: 0,
      message: 'Chuẩn bị (giọng đọc, bundle)',
    });
    this.log(`Job ${job.id} bắt đầu (project ${job.projectId})`);
    try {
      const result = await this.options.runner(entry.request, {
        jobId: job.id,
        signal: controller.signal,
        stage: (update) => {
          if (isTerminal(job.state)) return;
          this.enterStage(job, update);
        },
        warn: (message) => {
          job.warnings.push(message);
        },
      });
      if (controller.signal.aborted) {
        this.finish(job, 'cancelled', 'Đã huỷ');
        return;
      }
      job.outputs = result.outputs;
      job.sizeBytes = result.sizeBytes;
      job.durationSec = result.durationSec;
      job.width = result.width;
      job.height = result.height;
      job.fps = result.fps;
      job.hasAudio = result.hasAudio ?? null;
      job.warnings.push(...(result.warnings ?? []));
      job.progressPct = 100;
      this.finish(job, 'done', 'Hoàn tất');
    } catch (error) {
      if (controller.signal.aborted) {
        this.finish(job, 'cancelled', 'Đã huỷ');
      } else {
        job.error = error instanceof Error ? error.message : String(error);
        this.log(`Job ${job.id} lỗi: ${job.error}`);
        this.finish(job, 'failed', 'Lỗi');
      }
    }
  }

  private enterStage(job: Job, update: StageUpdate): void {
    const current = job.state in STAGE_RANK ? STAGE_RANK[job.state as RunStage] : -1;
    const next = STAGE_RANK[update.stage];
    if (next < current) return; // stages only move forward
    const changed = job.state !== update.stage;
    job.state = update.stage;
    const [lo, hi] = STAGE_RANGE[update.stage];
    const p = Math.min(1, Math.max(0, update.progress ?? 0));
    job.progressPct = Math.max(job.progressPct, Math.round((lo + (hi - lo) * p) * 10) / 10);
    job.etaSec = update.etaSec ?? null;
    if (update.message !== undefined) job.message = update.message;
    if (changed) this.persist(job);
  }

  private finish(job: Job, state: 'done' | 'failed' | 'cancelled', message: string): void {
    job.state = state;
    job.message = message;
    job.etaSec = null;
    job.finishedAt = this.now().toISOString();
    this.persist(job);
  }
}
