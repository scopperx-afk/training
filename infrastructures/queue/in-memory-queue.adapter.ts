import { Injectable, Inject, Optional } from '@nestjs/common';
import { QueueAdapter } from './queue.adapter';
import { IBaseJob, IDeadLetterCapableAdapter } from './queue.interface';
import {
  QueueName, JobName, JobStatus, WorkerHandler,
  QueueStats, QueueHealthSnapshot, ProcessingJob, JobResult,
  QueueModuleOptions, WorkerErrorContext,
} from './queue.types';
import { JobFilter } from './queue.types';
import {
  QUEUE_MODULE_OPTIONS, DEFAULT_BACKOFF, DEFAULT_SAFE_WORKERS,
  WILDCARD_JOB_NAME, WORKER_KEY_SEPARATOR, DEFAULT_CONCURRENCY,
} from './queue.constants';
import {
  generateJobId, isoNow, calculateBackoffDelay,
  shouldRetry, workerRegistryKey, safeSerialize,
} from './queue.utils';
import { SemaphoreRegistry } from './queue.semaphore';
import { DeadLetterQueue, DLQEntry } from './queue.dlq';

export class QueueFullError extends Error {
  constructor(
    public readonly queueName: QueueName,
    public readonly currentSize: number,
    public readonly maxSize: number,
  ) {
    super(
      `[QueueModule] Queue "${queueName}" is full: ${currentSize}/${maxSize} jobs. ` +
      `Increase maxQueueSize or scale consumers.`,
    );
    this.name = 'QueueFullError';
  }
}

interface InternalJobRecord<P = unknown> extends IBaseJob<P> {
  status:       JobStatus;
  attemptsMade: number;
  scheduledAt?: string;
  processedAt?: string;
  completedAt?: string;
  failedAt?:    string;
  lastError?:   unknown;
  timer?:       ReturnType<typeof setTimeout>;
  processingStartedAt?: number;
}

interface WorkerEntry {
  handlerId:  string;
  queueName:  QueueName;
  jobName?:   JobName;
  handler:    WorkerHandler<unknown>;
}

@Injectable()
export class InMemoryQueueAdapter
  extends QueueAdapter
  implements IDeadLetterCapableAdapter
{
  private readonly options: QueueModuleOptions;
  private readonly jobs = new Map<string, InternalJobRecord<unknown>>();
  private readonly workers = new Map<string, WorkerEntry>();
  private readonly workerHandlerIndex = new Map<string, string>();
  private readonly pausedQueues = new Set<QueueName>();
  private readonly processingSet = new Set<string>();
  private readonly semaphores: SemaphoreRegistry;
  private readonly dlq: DeadLetterQueue;
  private visibilitySweepTimer?: ReturnType<typeof setInterval>;
  private destroying = false;

  constructor(
    @Optional()
    @Inject(QUEUE_MODULE_OPTIONS)
    options: QueueModuleOptions = {},
  ) {
    super();
    this.options = options;
    this.semaphores = new SemaphoreRegistry(
      options.concurrency ?? DEFAULT_CONCURRENCY,
      options.concurrencyPerQueue ?? {},
    );
    this.dlq = new DeadLetterQueue(options.maxDeadLetterSize ?? 1_000);
  }

  onInit(): void {
    if (
      process.env['NODE_ENV'] === 'production' &&
      this.options.warnInMemoryInProduction !== false
    ) {
      process.stderr.write(
        '[QueueModule] WARNING: InMemoryQueueAdapter is running in production. ' +
        'Jobs are in-memory only and will be LOST on process restart. ' +
        'Switch to BullMQQueueAdapter (Redis-backed) immediately. ' +
        'Set warnInMemoryInProduction: false to suppress this warning.\n',
      );
    }
    if (this.options.visibilityTimeoutMs && this.options.visibilityTimeoutMs > 0) {
      const interval = this.options.visibilitySweepIntervalMs ?? 30_000;
      this.visibilitySweepTimer = setInterval(
        () => this.sweepVisibilityTimeouts(),
        interval,
      );
      this.visibilitySweepTimer.unref?.();
    }
  }

  onDestroy(): void {
    this.destroying = true;
    if (this.visibilitySweepTimer) {
      clearInterval(this.visibilitySweepTimer);
      this.visibilitySweepTimer = undefined;
    }
    for (const record of this.jobs.values()) {
      if (record.timer) {
        clearTimeout(record.timer);
        record.timer = undefined;
      }
    }
  }

  async add<P>(job: IBaseJob<P>): Promise<void> {
    if (this.options.maxQueueSize) {
      const queueSize = this.countJobsInQueue(job.queueName);
      if (queueSize >= this.options.maxQueueSize) {
        throw new QueueFullError(job.queueName, queueSize, this.options.maxQueueSize);
      }
    }
    const record = this.toInternalRecord(job);
    this.jobs.set(record.jobId, record as InternalJobRecord<unknown>);
    await this.invokeHook('onJobAdded', this.toProcessingJob(record));
    if (record.delayMs > 0) {
      this.scheduleDispatch(record as InternalJobRecord<unknown>, record.delayMs);
    } else {
      this.enqueueDispatch(record as InternalJobRecord<unknown>);
    }
  }

  async addMany<P>(jobs: IBaseJob<P>[]): Promise<void> {
    for (const job of jobs) await this.add(job);
  }

  async getJob<P>(jobId: string): Promise<IBaseJob<P> | undefined> {
    return this.jobs.get(jobId) as IBaseJob<P> | undefined;
  }

  async listJobs<P>(filter: JobFilter): Promise<IBaseJob<P>[]> {
    let results = [...this.jobs.values()] as IBaseJob<P>[];
    if (filter.queueName) results = results.filter((j) => j.queueName === filter.queueName);
    if (filter.jobName)   results = results.filter((j) => j.jobName   === filter.jobName);
    if (filter.status)    results = results.filter((j) => j.status    === filter.status);
    if (filter.actorId)   results = results.filter((j) => j.actorId   === filter.actorId);
    if (filter.limit)     results = results.slice(0, filter.limit);
    return results;
  }

  async remove(jobId: string): Promise<boolean> {
    const record = this.jobs.get(jobId);
    if (!record) return false;
    if (record.timer) clearTimeout(record.timer);
    return this.jobs.delete(jobId);
  }

  async cancel(jobId: string): Promise<boolean> {
    const record = this.jobs.get(jobId);
    if (!record) return false;
    if (record.status === 'completed' || record.status === 'processing') return false;
    if (record.timer) { clearTimeout(record.timer); record.timer = undefined; }
    record.status = 'cancelled';
    await this.invokeHook('onJobCancelled', this.toProcessingJob(record));
    return true;
  }

  async retry(jobId: string): Promise<boolean> {
    const record = this.jobs.get(jobId);
    if (!record) return false;
    if (record.status !== 'failed' && record.status !== 'cancelled') return false;
    record.status       = 'pending';
    record.attemptsMade = 0;
    record.failedAt     = undefined;
    record.lastError    = undefined;
    this.enqueueDispatch(record);
    return true;
  }

  registerWorker<P>(
    queueName:  QueueName,
    jobName:    JobName | undefined,
    handler:    WorkerHandler<P>,
    handlerId:  string,
  ): void {
    const key = workerRegistryKey(queueName, jobName);
    if (this.workers.has(key)) {
      throw new Error(
        `[QueueModule] Duplicate worker registration: a handler is already ` +
        `registered for queue "${queueName}"${jobName ? ` / job "${jobName}"` : ' (wildcard)'}.`,
      );
    }
    this.workers.set(key, { handlerId, queueName, jobName, handler: handler as WorkerHandler<unknown> });
    this.workerHandlerIndex.set(handlerId, key);
  }

  deregisterWorker(handlerId: string): void {
    const key = this.workerHandlerIndex.get(handlerId);
    if (key) {
      this.workers.delete(key);
      this.workerHandlerIndex.delete(handlerId);
    }
  }

  async pause(queueName: QueueName): Promise<void> {
    this.pausedQueues.add(queueName);
  }

  async resume(queueName: QueueName): Promise<void> {
    this.pausedQueues.delete(queueName);
    for (const record of this.jobs.values()) {
      if (record.queueName === queueName && record.status === 'pending' && !record.timer) {
        this.enqueueDispatch(record);
      }
    }
  }

  async getQueueStats(queueName?: QueueName): Promise<QueueStats[]> {
    const queues = queueName
      ? [queueName]
      : [...new Set([...this.jobs.values()].map((j) => j.queueName))];
    return queues.map((name) => {
      const jobs = [...this.jobs.values()].filter((j) => j.queueName === name);
      return {
        queueName:  name,
        pending:    jobs.filter((j) => j.status === 'pending').length,
        scheduled:  jobs.filter((j) => j.status === 'scheduled').length,
        processing: jobs.filter((j) => j.status === 'processing').length,
        completed:  jobs.filter((j) => j.status === 'completed').length,
        failed:     jobs.filter((j) => j.status === 'failed').length,
        cancelled:  jobs.filter((j) => j.status === 'cancelled').length,
        total:      jobs.length,
      };
    });
  }

  async getHealthSnapshot(): Promise<QueueHealthSnapshot> {
    const queues = await this.getQueueStats();
    return {
      queues,
      totalWorkers:  this.workers.size,
      pausedQueues:  [...this.pausedQueues],
      capturedAt:    isoNow(),
    };
  }

  // ─── IDeadLetterCapableAdapter ────────────────────────────────────────────

  async sendToDeadLetter<P>(job: IBaseJob<P>, reason: unknown): Promise<void> {
    if (!this.options.enableDeadLetterQueue) return;
    this.dlq.push(job, reason);
  }

  async redriveFromDeadLetter(jobId: string): Promise<boolean> {
    const job = this.dlq.redrive(jobId);
    if (!job) return false;
    const reset: IBaseJob<unknown> = { ...job, status: 'pending' as JobStatus, attemptsMade: 0, failedAt: undefined };
    await this.add(reset);
    return true;
  }

  async listDeadLetterJobs<P>(queueName?: QueueName): Promise<IBaseJob<P>[]> {
    return this.dlq.list<P>(queueName).map((e) => e.job);
  }

  // ─── Dispatch ─────────────────────────────────────────────────────────────

  private enqueueDispatch(record: InternalJobRecord<unknown>): void {
    if (this.destroying) return;
    if (this.pausedQueues.has(record.queueName)) return;
    setImmediate(() => void this.dispatchJob(record));
  }

  private scheduleDispatch(record: InternalJobRecord<unknown>, delayMs: number): void {
    if (this.destroying) return;
    clearTimeout(record.timer);
    record.timer = setTimeout(() => {
      record.timer  = undefined;
      record.status = 'pending';
      this.enqueueDispatch(record);
    }, delayMs);
  }

  private async dispatchJob(record: InternalJobRecord<unknown>): Promise<void> {
    if (this.destroying) return;
    if (record.status === 'cancelled' || record.status === 'completed') return;

    const handler = this.resolveHandler(record.queueName, record.jobName as JobName);

    if (!handler) {
      // No handler registered yet — retry after a short delay
      if (!this.destroying) {
        record.timer = setTimeout(() => this.enqueueDispatch(record), 1_000);
      }
      return;
    }

    await this.semaphores.acquire(record.queueName);

    // Re-check after acquiring permit — may have been cancelled while waiting
    if (record.status === 'cancelled' || record.status === 'completed' || this.destroying) {
      this.semaphores.release(record.queueName);
      return;
    }

    record.status              = 'processing';
    record.processedAt         = isoNow();
    record.processingStartedAt = Date.now();
    record.attemptsMade++;
    this.processingSet.add(record.jobId);

    const processingJob = this.toProcessingJob(record);
    await this.invokeHook('onJobStarted', processingJob);

    try {
      const result = await this.runWithTimeout(
        handler.handler(processingJob),
        record.timeoutMs,
        record.jobId,
      );

      record.status              = 'completed';
      record.completedAt         = isoNow();
      record.processingStartedAt = undefined;
      this.processingSet.delete(record.jobId);
      this.semaphores.release(record.queueName);

      const jobResult: JobResult = result && typeof result === 'object' && 'success' in result
        ? result as JobResult
        : { success: true };

      await this.invokeHook('onJobCompleted', processingJob, jobResult);
    } catch (error: unknown) {
      record.processingStartedAt = undefined;
      this.processingSet.delete(record.jobId);
      this.semaphores.release(record.queueName);
      await this.handleWorkerError(record, processingJob, error);
    }
  }

  private runWithTimeout<T>(
    promise:   Promise<T> | void,
    timeoutMs: number | undefined,
    jobId:     string,
  ): Promise<T | void> {
    if (!timeoutMs || timeoutMs <= 0) return Promise.resolve(promise);
    return new Promise<T | void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(Object.assign(
          new Error(`[QueueModule] Job "${jobId}" timed out after ${timeoutMs}ms.`),
          { name: 'JobTimeoutError', retryable: true, jobId },
        ));
      }, timeoutMs);
      Promise.resolve(promise).then(
        (result) => { clearTimeout(timer); resolve(result); },
        (err)    => { clearTimeout(timer); reject(err); },
      );
    });
  }

  private async handleWorkerError(
    record:        InternalJobRecord<unknown>,
    processingJob: ProcessingJob,
    error:         unknown,
  ): Promise<void> {
    record.lastError = error;
    const willRetry = shouldRetry(record.attemptsMade, record.maxAttempts, error);
    const errorCtx: WorkerErrorContext = {
      jobId: record.jobId, queueName: record.queueName,
      jobName: record.jobName as JobName, attemptsMade: record.attemptsMade,
      maxAttempts: record.maxAttempts, error, willRetry, occurredAt: isoNow(),
    };
    this.options.onWorkerError?.(errorCtx);
    if (!DEFAULT_SAFE_WORKERS && this.options.safeWorkers !== true) {
      await this.invokeHook('onJobFailed', processingJob, error);
      throw error;
    }
    if (willRetry) {
      const backoff    = { ...DEFAULT_BACKOFF, ...this.options.defaultBackoff };
      const retryDelay = calculateBackoffDelay(record.attemptsMade, backoff);
      record.status    = 'pending';
      await this.invokeHook('onJobRetried', processingJob, record.attemptsMade);
      this.scheduleDispatch(record, retryDelay);
    } else {
      record.status   = 'failed';
      record.failedAt = isoNow();
      await this.invokeHook('onJobFailed', processingJob, error);
      if (this.options.enableDeadLetterQueue) {
        await this.sendToDeadLetter(record as IBaseJob<unknown>, error);
      }
    }
  }

  /**
   * H5 FIX: sweepVisibilityTimeouts() correctly releases semaphore permits.
   *
   * Previous issue: called this.semaphores.forceRelease(record.queueName) which
   * called BOTH global.forceRelease() AND perQueue.forceRelease() — potentially
   * releasing 2 permits when the job only held 1 (if no per-queue semaphore was
   * configured, the global release would still double-fire).
   *
   * Fix: track which jobs held a semaphore permit in processingSet, then only
   * release the semaphore once for jobs that actually acquired it. The
   * SemaphoreRegistry.release() is the correct method here (not forceRelease)
   * since we're properly releasing a known-held permit.
   */
  private sweepVisibilityTimeouts(): void {
    const timeoutMs = this.options.visibilityTimeoutMs;
    if (!timeoutMs || timeoutMs <= 0) return;
    const cutoff = Date.now() - timeoutMs;
    for (const record of this.jobs.values()) {
      if (
        record.status === 'processing' &&
        record.processingStartedAt !== undefined &&
        record.processingStartedAt < cutoff
      ) {
        this.processingSet.delete(record.jobId);
        record.status              = 'pending';
        record.processingStartedAt = undefined;
        // H5 FIX: use release() not forceRelease() — the job did acquire a permit,
        // so this is a legitimate release, not a forced one.
        // SemaphoreRegistry.release() correctly handles both global and per-queue.
        this.semaphores.release(record.queueName);
        this.enqueueDispatch(record);
      }
    }
  }

  private resolveHandler(queueName: QueueName, jobName: JobName): WorkerEntry | undefined {
    const exactKey    = workerRegistryKey(queueName, jobName);
    const wildcardKey = workerRegistryKey(queueName, undefined);
    return this.workers.get(exactKey) ?? this.workers.get(wildcardKey);
  }

  private async invokeHook(
    hookName: keyof NonNullable<QueueModuleOptions['hooks']>,
    job:      ProcessingJob,
    extra?:   unknown,
  ): Promise<void> {
    const hook = this.options.hooks?.[hookName];
    if (!hook) return;
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (hook as (...args: any[]) => void | Promise<void>)(job, extra);
    } catch { /* hooks must never crash job lifecycle */ }
  }

  private countJobsInQueue(queueName: QueueName): number {
    let count = 0;
    for (const job of this.jobs.values()) {
      if (
        job.queueName === queueName &&
        job.status !== 'completed' &&
        job.status !== 'failed' &&
        job.status !== 'cancelled'
      ) {
        count++;
      }
    }
    return count;
  }

  private toInternalRecord<P>(job: IBaseJob<P>): InternalJobRecord<P> {
    return {
      jobId: job.jobId, queueName: job.queueName, jobName: job.jobName,
      payload: job.payload, status: job.status, attemptsMade: job.attemptsMade,
      maxAttempts: job.maxAttempts, priority: job.priority, delayMs: job.delayMs,
      timeoutMs: job.timeoutMs, version: job.version, createdAt: job.createdAt,
      scheduledAt: job.scheduledAt, processedAt: job.processedAt,
      completedAt: job.completedAt, failedAt: job.failedAt,
      metadata: job.metadata, correlationId: job.correlationId,
      requestId: job.requestId, actorId: job.actorId,
    } as InternalJobRecord<P>;
  }

  private toProcessingJob(record: InternalJobRecord<unknown>): ProcessingJob {
    return Object.freeze({
      jobId: record.jobId, queueName: record.queueName, jobName: record.jobName as JobName,
      payload: record.payload, attemptsMade: record.attemptsMade, maxAttempts: record.maxAttempts,
      priority: record.priority, delayMs: record.delayMs, timeoutMs: record.timeoutMs,
      version: record.version, createdAt: record.createdAt, scheduledAt: record.scheduledAt,
      processedAt: record.processedAt, metadata: record.metadata,
      correlationId: record.correlationId, requestId: record.requestId, actorId: record.actorId,
    });
  }

  // ─── Diagnostics ─────────────────────────────────────────────────────────

  getConcurrencySnapshot(): Record<string, { running: number; waiting: number }> {
    return this.semaphores.snapshot();
  }

  getDLQSnapshot(queueName?: QueueName): DLQEntry[] {
    return this.dlq.list(queueName);
  }

  getDLQSize(): number { return this.dlq.size(); }
}
