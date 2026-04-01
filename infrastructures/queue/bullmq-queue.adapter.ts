import { Injectable, Inject, Optional } from '@nestjs/common';
import { QueueAdapter }                 from './queue.adapter';
import { IBaseJob, IDeadLetterCapableAdapter } from './queue.interface';
import {
  QueueName, JobName, WorkerHandler,
  QueueStats, QueueHealthSnapshot, JobFilter,
  QueueModuleOptions, JobStatus, ProcessingJob,
  BackoffConfig, JobPriority,
} from './queue.types';
import {
  QUEUE_MODULE_OPTIONS,
  DEFAULT_BACKOFF,
  DEFAULT_CONCURRENCY,
  SYSTEM_QUEUES,
  WILDCARD_JOB_NAME,
} from './queue.constants';
import {
  isoNow,
  workerRegistryKey,
  calculateBackoffDelay,
  generateJobId,
  safeSerialize,
} from './queue.utils';

import { BULLMQ_REDIS_CLIENT } from '../cachemanger/redis/redis.tokens';

// Re-export for backwards compatibility — but the canonical import is above.
export { BULLMQ_REDIS_CLIENT } from '../cachemanger/redis/redis.tokens';

// ─── BullMQ type surface ───────────────────────────────────────────────────────

interface BullMQJobsOptions {
  jobId?:             string;
  delay?:             number;
  attempts?:          number;
  priority?:          number;
  backoff?:           { type: string; delay?: number } | number;
  removeOnComplete?:  boolean | number | { count?: number; age?: number };
  removeOnFail?:      boolean | number | { count?: number; age?: number };
}

interface BullMQJobInstance<D = unknown> {
  id?:          string | undefined;
  name:         string;
  data:         D;
  opts:         BullMQJobsOptions;
  attemptsMade: number;
  processedOn?: number | null;
  finishedOn?:  number | null;
  failedReason?: string;
  remove():     Promise<void>;
  retry(state?: 'failed' | 'completed'): Promise<void>;
  moveToDelayed(timestamp: number, token?: string): Promise<void>;
  getState():   Promise<string>;
}

interface BullMQQueue<D = unknown> {
  add(name: string, data: D, opts?: BullMQJobsOptions): Promise<BullMQJobInstance<D>>;
  addBulk(jobs: Array<{ name: string; data: D; opts?: BullMQJobsOptions }>): Promise<BullMQJobInstance<D>[]>;
  getJob(id: string): Promise<BullMQJobInstance<D> | undefined | null>;
  getJobs(types: string[], start?: number, end?: number, asc?: boolean): Promise<BullMQJobInstance<D>[]>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  isPaused(): Promise<boolean>;
  getJobCounts(...types: string[]): Promise<Record<string, number>>;
  close(): Promise<void>;
}

type BullMQProcessorFn<D> = (job: BullMQJobInstance<D>) => Promise<unknown>;
type BullMQBackoffStrategy = (
  attemptsMade: number,
  type:         string,
  err:          Error,
  job:          BullMQJobInstance<unknown>,
) => number;

interface BullMQWorkerOptions {
  connection:          unknown;
  concurrency?:        number;
  stalledInterval?:    number;
  maxStalledCount?:    number;
  backoffStrategies?:  Record<string, BullMQBackoffStrategy>;
  removeOnComplete?:   boolean | number | { count?: number };
  removeOnFail?:       boolean | number | { count?: number };
}

interface BullMQWorkerInstance {
  close(force?: boolean): Promise<void>;
  on(event: 'failed',    cb: (job: BullMQJobInstance<unknown> | undefined, err: Error) => void): this;
  on(event: 'completed', cb: (job: BullMQJobInstance<unknown>) => void): this;
  on(event: 'error',     cb: (err: Error) => void): this;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on(event: string, cb: (...args: any[]) => void): this;
}

interface StoredJobData<P = unknown> {
  envelope:     IBaseJob<P>;
  backoffConfig?: BackoffConfig;
}

interface DLQStoredData {
  originalEnvelope: IBaseJob<unknown>;
  errorMessage:     string;
  deadLetteredAt:   string;
  rawError?:        string;
}

interface HandlerEntry {
  handlerId: string;
  jobName?:  JobName;
  handler:   WorkerHandler<unknown>;
}

@Injectable()
export class BullMQQueueAdapter
  extends QueueAdapter
  implements IDeadLetterCapableAdapter
{
  private readonly options: QueueModuleOptions;
  private readonly queues = new Map<QueueName, BullMQQueue<StoredJobData>>();
  private readonly queueWorkers = new Map<QueueName, BullMQWorkerInstance>();
  private readonly queueHandlers = new Map<QueueName, HandlerEntry[]>();
  private readonly workerKeyToHandlerId = new Map<string, string>();
  private readonly pausedQueues = new Set<QueueName>();
  private dlqQueue: BullMQQueue<DLQStoredData> | undefined;

  constructor(
    /**
     * FIX CRITICAL #2: This token now resolves correctly because it is
     * imported from redis/redis.tokens.ts — the same Symbol instance that
     * RedisModule provides the client under.
     */
    @Inject(BULLMQ_REDIS_CLIENT)
    private readonly redis: unknown,

    @Optional()
    @Inject(QUEUE_MODULE_OPTIONS)
    options: QueueModuleOptions = {},
  ) {
    super();
    this.options = options;
  }

  async add<P>(job: IBaseJob<P>): Promise<void> {
    const queue = this.getOrCreateQueue(job.queueName);
    const data: StoredJobData<P> = { envelope: job, backoffConfig: this.resolvedBackoff() };
    await queue.add(job.jobName, data, this.buildJobOpts(job));
  }

  async addMany<P>(jobs: IBaseJob<P>[]): Promise<void> {
    const byQueue = new Map<QueueName, IBaseJob<unknown>[]>();
    for (const job of jobs) {
      const list = byQueue.get(job.queueName) ?? [];
      list.push(job as IBaseJob<unknown>);
      byQueue.set(job.queueName, list);
    }
    for (const [queueName, queueJobs] of byQueue.entries()) {
      const queue = this.getOrCreateQueue(queueName);
      await queue.addBulk(
        queueJobs.map((j) => ({
          name: j.jobName,
          data: { envelope: j, backoffConfig: this.resolvedBackoff() } satisfies StoredJobData,
          opts: this.buildJobOpts(j),
        })),
      );
    }
  }

  async getJob<P>(jobId: string): Promise<IBaseJob<P> | undefined> {
    for (const [queueName, queue] of this.queues.entries()) {
      const bullJob = await queue.getJob(jobId).catch(() => undefined);
      if (bullJob) {
        return this.fromBullJob<P>(bullJob as BullMQJobInstance<StoredJobData<P>>, queueName as QueueName);
      }
    }
    return undefined;
  }

  async listJobs<P>(filter: JobFilter): Promise<IBaseJob<P>[]> {
    if (filter.status === 'cancelled') return [];
    const bullTypes = filter.status
      ? [this.toBullMQStateType(filter.status)]
      : ['wait', 'active', 'completed', 'failed', 'delayed', 'prioritized'];
    const targetQueues: Array<[QueueName, BullMQQueue<StoredJobData>]> = filter.queueName
      ? (() => { const q = this.queues.get(filter.queueName); return q ? [[filter.queueName, q]] : []; })()
      : [...this.queues.entries()] as Array<[QueueName, BullMQQueue<StoredJobData>]>;
    const results: IBaseJob<P>[] = [];
    const limit = filter.limit ?? 100;
    for (const [queueName, queue] of targetQueues) {
      const bullJobs = await queue.getJobs(bullTypes, 0, limit).catch(() => []);
      for (const bullJob of bullJobs) {
        if (results.length >= limit) break;
        const job = this.fromBullJob<P>(bullJob as BullMQJobInstance<StoredJobData<P>>, queueName);
        if (filter.jobName  && job.jobName  !== filter.jobName)  continue;
        if (filter.actorId  && job.actorId  !== filter.actorId)  continue;
        results.push(job);
      }
    }
    return results;
  }

  async remove(jobId: string): Promise<boolean> {
    for (const queue of this.queues.values()) {
      const bullJob = await queue.getJob(jobId).catch(() => undefined);
      if (bullJob) { await bullJob.remove().catch(() => undefined); return true; }
    }
    return false;
  }

  async cancel(jobId: string): Promise<boolean> {
    for (const queue of this.queues.values()) {
      const bullJob = await queue.getJob(jobId).catch(() => undefined);
      if (!bullJob) continue;
      const state = await bullJob.getState().catch(() => 'unknown');
      if (state === 'active') {
        await bullJob.remove().catch(() => undefined);
        return false;
      }
      if (state === 'completed' || state === 'failed') return false;
      await bullJob.remove().catch(() => undefined);
      return true;
    }
    return false;
  }

  async retry(jobId: string): Promise<boolean> {
    for (const queue of this.queues.values()) {
      const bullJob = await queue.getJob(jobId).catch(() => undefined);
      if (!bullJob) continue;
      const state = await bullJob.getState().catch(() => 'unknown');
      if (state !== 'failed' && state !== 'completed') return false;
      const stored = bullJob.data as StoredJobData | undefined;
      if (!stored?.envelope) return false;
      await bullJob.remove().catch(() => undefined);
      const envelope = stored.envelope;
      await queue.add(envelope.jobName, stored, this.buildJobOpts(envelope));
      return true;
    }
    return false;
  }

  registerWorker<P>(
    queueName:  QueueName,
    jobName:    JobName | undefined,
    handler:    WorkerHandler<P>,
    handlerId:  string,
  ): void {
    const regKey = workerRegistryKey(queueName, jobName);
    if (this.workerKeyToHandlerId.has(regKey)) {
      throw new Error(
        `[BullMQQueueAdapter] Duplicate worker registration: ` +
        `queue="${queueName}" job="${jobName ?? WILDCARD_JOB_NAME}".`,
      );
    }
    this.workerKeyToHandlerId.set(regKey, handlerId);
    const handlers = this.queueHandlers.get(queueName) ?? [];
    handlers.push({ handlerId, jobName, handler: handler as WorkerHandler<unknown> });
    this.queueHandlers.set(queueName, handlers);
    if (!this.queueWorkers.has(queueName)) {
      this.createQueueWorker(queueName);
    }
  }

  deregisterWorker(handlerId: string): void {
    for (const [regKey, id] of this.workerKeyToHandlerId.entries()) {
      if (id === handlerId) { this.workerKeyToHandlerId.delete(regKey); break; }
    }
    for (const [queueName, handlers] of this.queueHandlers.entries()) {
      const filtered = handlers.filter((h) => h.handlerId !== handlerId);
      if (filtered.length === handlers.length) continue;
      if (filtered.length === 0) {
        this.queueHandlers.delete(queueName);
        const worker = this.queueWorkers.get(queueName);
        if (worker) { void worker.close().catch(() => undefined); this.queueWorkers.delete(queueName); }
      } else {
        this.queueHandlers.set(queueName, filtered);
      }
      break;
    }
  }

  async pause(queueName: QueueName): Promise<void> {
    const queue = this.queues.get(queueName);
    if (queue) { await queue.pause(); this.pausedQueues.add(queueName); }
  }

  async resume(queueName: QueueName): Promise<void> {
    const queue = this.queues.get(queueName);
    if (queue) { await queue.resume(); this.pausedQueues.delete(queueName); }
  }

  async getQueueStats(queueName?: QueueName): Promise<QueueStats[]> {
    const targets: Array<[QueueName, BullMQQueue<StoredJobData>]> = queueName
      ? (() => { const q = this.queues.get(queueName); return q ? [[queueName, q] as [QueueName, BullMQQueue<StoredJobData>]] : []; })()
      : [...this.queues.entries()] as Array<[QueueName, BullMQQueue<StoredJobData>]>;
    const stats: QueueStats[] = [];
    for (const [name, queue] of targets) {
      if ((name as string) === SYSTEM_QUEUES.DEAD_LETTER) continue;
      const counts = await queue.getJobCounts('wait', 'delayed', 'active', 'completed', 'failed', 'prioritized').catch(() => ({} as Record<string, number>));
      stats.push({
        queueName: name,
        pending:    (counts['wait'] ?? 0) + (counts['prioritized'] ?? 0),
        scheduled:  counts['delayed'] ?? 0,
        processing: counts['active'] ?? 0,
        completed:  counts['completed'] ?? 0,
        failed:     counts['failed'] ?? 0,
        cancelled:  0,
        total:      Object.values(counts).reduce((a, b) => a + b, 0),
      });
    }
    return stats;
  }

  async getHealthSnapshot(): Promise<QueueHealthSnapshot> {
    const queues = await this.getQueueStats();
    const actuallyPaused: QueueName[] = [];
    for (const [name, queue] of this.queues.entries()) {
      if ((name as string) === SYSTEM_QUEUES.DEAD_LETTER) continue;
      const paused = await queue.isPaused().catch(() => false);
      if (paused) actuallyPaused.push(name);
    }
    return { queues, totalWorkers: this.queueWorkers.size, pausedQueues: actuallyPaused, capturedAt: isoNow() };
  }

  async sendToDeadLetter<P>(job: IBaseJob<P>, reason: unknown): Promise<void> {
    const dlq = this.getOrCreateDLQQueue();
    const errorMessage = reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason);
    await dlq.add(job.jobName, {
      originalEnvelope: job as IBaseJob<unknown>,
      errorMessage, deadLetteredAt: isoNow(), rawError: safeSerialize(reason),
    }, { jobId: `dlq:${job.jobId}`, removeOnComplete: false, removeOnFail: false });
  }

  async redriveFromDeadLetter(jobId: string): Promise<boolean> {
    const dlq = this.getOrCreateDLQQueue();
    const dlqJob = await dlq.getJob(`dlq:${jobId}`).catch(() => undefined);
    if (!dlqJob) return false;
    const { originalEnvelope } = dlqJob.data as DLQStoredData;
    const queue = this.getOrCreateQueue(originalEnvelope.queueName);
    await queue.add(originalEnvelope.jobName, {
      envelope: originalEnvelope, backoffConfig: this.resolvedBackoff(),
    }, { jobId: `redrive:${originalEnvelope.jobId}:${generateJobId().slice(0, 8)}`, attempts: originalEnvelope.maxAttempts, priority: originalEnvelope.priority, backoff: { type: 'custom' }, removeOnComplete: { count: 1000 }, removeOnFail: { count: 5000 } });
    await dlqJob.remove().catch(() => undefined);
    return true;
  }

  async listDeadLetterJobs<P>(queueName?: QueueName): Promise<IBaseJob<P>[]> {
    const dlq = this.getOrCreateDLQQueue();
    const bullJobs = await dlq.getJobs(['wait', 'delayed', 'prioritized'], 0, 1000).catch(() => []);
    const results: IBaseJob<P>[] = [];
    for (const bullJob of bullJobs) {
      const { originalEnvelope } = bullJob.data as DLQStoredData;
      if (queueName && originalEnvelope.queueName !== queueName) continue;
      results.push(originalEnvelope as IBaseJob<P>);
    }
    return results;
  }

  async onInit(): Promise<void> { /* Queues/workers created lazily */ }

  async onDestroy(): Promise<void> {
    await Promise.all([...this.queueWorkers.values()].map((w) => w.close().catch(() => undefined)));
    await Promise.all([...this.queues.values()].map((q) => q.close().catch(() => undefined)));
    if (this.dlqQueue) await this.dlqQueue.close().catch(() => undefined);
    this.queueWorkers.clear(); this.queues.clear();
    this.queueHandlers.clear(); this.workerKeyToHandlerId.clear();
    this.pausedQueues.clear();
  }

  private getOrCreateQueue(queueName: QueueName): BullMQQueue<StoredJobData> {
    let queue = this.queues.get(queueName);
    if (!queue) { queue = this.createBullMQQueue<StoredJobData>(queueName as string); this.queues.set(queueName, queue); }
    return queue;
  }

  private getOrCreateDLQQueue(): BullMQQueue<DLQStoredData> {
    if (!this.dlqQueue) this.dlqQueue = this.createBullMQQueue<DLQStoredData>(SYSTEM_QUEUES.DEAD_LETTER as string);
    return this.dlqQueue;
  }

  private createBullMQQueue<D>(name: string): BullMQQueue<D> {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { Queue } = require('bullmq') as { Queue: new (name: string, opts: { connection: unknown }) => BullMQQueue<D> };
      return new Queue(name, { connection: this.redis });
    } catch (err) {
      throw new Error(`[BullMQQueueAdapter] Cannot create queue "${name}". Install bullmq. Original: ${String(err)}`);
    }
  }

  private createQueueWorker(queueName: QueueName): void {
    const concurrency = this.options.concurrencyPerQueue?.[queueName as string] ?? this.options.concurrency ?? DEFAULT_CONCURRENCY;
    const stalledInterval = this.options.visibilityTimeoutMs ?? undefined;
    const backoffConfig = this.resolvedBackoff();

    const processor: BullMQProcessorFn<StoredJobData> = async (bullJob) => {
      const stored = bullJob.data;
      if (!stored?.envelope) throw new Error(`[BullMQQueueAdapter] Job ${bullJob.id ?? '?'} has no stored envelope.`);
      const processingJob = this.toProcessingJob(stored, bullJob);
      const handler = this.resolveHandler(queueName, processingJob.jobName);
      if (!handler) { process.stderr.write(`[BullMQQueueAdapter] No handler for queue="${queueName}" job="${processingJob.jobName}". Skipped.\n`); return; }
      await handler(processingJob);
    };

    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { Worker } = require('bullmq') as {
        Worker: new (name: string, processor: BullMQProcessorFn<StoredJobData>, opts: BullMQWorkerOptions) => BullMQWorkerInstance;
      };
      const worker = new Worker(queueName, processor, {
        connection: this.redis, concurrency, stalledInterval,
        removeOnComplete: { count: 1000 }, removeOnFail: { count: 5000 },
        backoffStrategies: {
          custom: (attemptsMade, _type, _err, job) => {
            const stored = job.data as StoredJobData | undefined;
            const cfg = stored?.backoffConfig ?? backoffConfig;
            return calculateBackoffDelay(attemptsMade, cfg);
          },
        },
      });

      worker.on('failed', (bullJob, err) => {
        if (!bullJob || !this.options.enableDeadLetterQueue) return;
        const maxAttempts = bullJob.opts.attempts ?? 1;
        if (bullJob.attemptsMade < maxAttempts) return;
        const stored = bullJob.data as StoredJobData | undefined;
        if (!stored?.envelope) return;
        void this.sendToDeadLetter(stored.envelope, err).catch((dlqErr) => {
          process.stderr.write(`[BullMQQueueAdapter] DLQ failed for ${bullJob.id ?? '?'}: ${String(dlqErr)}\n`);
        });
      });

      worker.on('error', (err) => {
        process.stderr.write(`[BullMQQueueAdapter] Worker error on "${queueName}": ${String(err)}\n`);
        this.options.onWorkerError?.({
          jobId: 'WORKER_LEVEL', queueName, jobName: '*' as JobName,
          attemptsMade: 0, maxAttempts: 0, error: err, willRetry: false, occurredAt: isoNow(),
        });
      });

      this.queueWorkers.set(queueName, worker);
    } catch (err) {
      throw new Error(`[BullMQQueueAdapter] Cannot create Worker for "${queueName}". Original: ${String(err)}`);
    }
  }

  private resolveHandler(queueName: QueueName, jobName: JobName): WorkerHandler<unknown> | undefined {
    const handlers = this.queueHandlers.get(queueName);
    if (!handlers || handlers.length === 0) return undefined;
    const exact = handlers.find((h) => h.jobName === jobName);
    if (exact) return exact.handler;
    return handlers.find((h) => h.jobName === undefined)?.handler;
  }

  private toProcessingJob<P>(stored: StoredJobData<P>, bullJob: BullMQJobInstance<StoredJobData<P>>): ProcessingJob<P> {
    const env = stored.envelope;
    return {
      jobId: env.jobId, queueName: env.queueName, jobName: env.jobName, payload: env.payload,
      attemptsMade: bullJob.attemptsMade, maxAttempts: env.maxAttempts, priority: env.priority,
      delayMs: env.delayMs, timeoutMs: env.timeoutMs, metadata: env.metadata,
      correlationId: env.correlationId, requestId: env.requestId, actorId: env.actorId,
      version: env.version, createdAt: env.createdAt, scheduledAt: env.scheduledAt, processedAt: isoNow(),
    };
  }

  private fromBullJob<P>(bullJob: BullMQJobInstance<StoredJobData<P>>, queueName: QueueName): IBaseJob<P> {
    const stored = bullJob.data as StoredJobData<P> | null | undefined;
    if (stored?.envelope) {
      return {
        ...stored.envelope,
        attemptsMade: bullJob.attemptsMade,
        processedAt: bullJob.processedOn ? new Date(bullJob.processedOn).toISOString() : stored.envelope.processedAt,
        completedAt: bullJob.finishedOn && !bullJob.failedReason ? new Date(bullJob.finishedOn).toISOString() : stored.envelope.completedAt,
        failedAt: bullJob.finishedOn && bullJob.failedReason ? new Date(bullJob.finishedOn).toISOString() : stored.envelope.failedAt,
        status: this.toFrameworkStatus(bullJob),
      };
    }
    return {
      jobId: bullJob.id ?? generateJobId(), queueName, jobName: bullJob.name as JobName,
      payload: bullJob.data as unknown as P, status: this.toFrameworkStatus(bullJob),
      attemptsMade: bullJob.attemptsMade, maxAttempts: bullJob.opts.attempts ?? 3,
      priority: (bullJob.opts.priority ?? 3) as JobPriority, delayMs: bullJob.opts.delay ?? 0,
      version: 1, createdAt: isoNow(),
    };
  }

  private toFrameworkStatus(bullJob: BullMQJobInstance<unknown>): JobStatus {
    if (bullJob.finishedOn) return bullJob.failedReason ? 'failed' : 'completed';
    if (bullJob.processedOn) return 'processing';
    if ((bullJob.opts.delay ?? 0) > 0 && !bullJob.processedOn) return 'scheduled';
    return 'pending';
  }

  private toBullMQStateType(status: JobStatus): string {
    const map: Record<JobStatus, string> = {
      pending: 'wait', scheduled: 'delayed', processing: 'active',
      completed: 'completed', failed: 'failed', cancelled: 'wait',
    };
    return map[status] ?? 'wait';
  }

  private buildJobOpts(job: IBaseJob<unknown>): BullMQJobsOptions {
    return {
      jobId: job.jobId, delay: job.delayMs > 0 ? job.delayMs : undefined,
      attempts: job.maxAttempts, priority: job.priority, backoff: { type: 'custom' },
      removeOnComplete: { count: 1000 }, removeOnFail: { count: 5000 },
    };
  }

  private resolvedBackoff(): BackoffConfig {
    return { ...DEFAULT_BACKOFF, ...this.options.defaultBackoff };
  }
}
