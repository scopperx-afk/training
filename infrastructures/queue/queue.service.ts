import {
  Injectable, Inject, Optional,
  OnApplicationBootstrap, OnApplicationShutdown,
} from '@nestjs/common';
import { QueueAdapter }     from './queue.adapter';
import { IBaseJob, IWorkerRecord, IDeadLetterCapableAdapter } from './queue.interface';
import {
  QueueName, JobName, JobOptions, WorkerHandler,
  QueueStats, QueueHealthSnapshot, JobFilter, QueueModuleOptions,
  ProcessingJob, JobResult,
} from './queue.types';
import { QUEUE_MODULE_OPTIONS }       from './queue.constants';
import { generateJobId, isoNow, serializeJob } from './queue.utils';
import { validateQueueModuleOptions } from './queue.schema';
import { QueueContextService }        from './queue.context';
import { BaseJob }                    from './base-job';

// ─── Optional integration interfaces ─────────────────────────────────────────

interface ILogger {
  info(message: string,  metadata?: Record<string, unknown>): void;
  warn(message: string,  metadata?: Record<string, unknown>): void;
  error(message: string, error?: unknown, metadata?: Record<string, unknown>): void;
  debug(message: string, metadata?: Record<string, unknown>): void;
  child(context: string): ILogger;
}

interface IEventPublisher {
  publish(event: {
    eventId:       string;
    eventName:     string & Record<never, never>;
    occurredAt:    string;
    source:        string;
    version:       number;
    payload:       unknown;
    correlationId?: string;
    requestId?:    string;
    actorId?:      string;
  }): Promise<void>;
}

interface IEventContextService {
  run<T>(store: { correlationId?: string; requestId?: string; actorId?: string }, callback: () => T): T;
}

export const QUEUE_LOGGER_TOKEN        = 'QUEUE_LOGGER_TOKEN';
export const QUEUE_EVENTS_TOKEN        = 'QUEUE_EVENTS_TOKEN';
export const QUEUE_EVENT_CONTEXT_TOKEN = 'QUEUE_EVENT_CONTEXT_TOKEN';
@Injectable()
export class QueueService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly options: QueueModuleOptions;
  private readonly logger:  ILogger | null;

  private readonly workerRegistry = new Map<string, IWorkerRecord>();

  constructor(
    private readonly adapter: QueueAdapter,

    @Optional()
    @Inject(QUEUE_MODULE_OPTIONS)
    rawOptions: QueueModuleOptions = {},

    @Optional()
    @Inject(QUEUE_LOGGER_TOKEN)
    logger: ILogger | null = null,

    @Optional()
    @Inject(QUEUE_EVENTS_TOKEN)
    private readonly events: IEventPublisher | null = null,

    @Optional()
    private readonly queueCtx: QueueContextService | null = null,

    @Optional()
    @Inject(QUEUE_EVENT_CONTEXT_TOKEN)
    private readonly eventCtx: IEventContextService | null = null,
  ) {
    this.options = validateQueueModuleOptions(rawOptions) as QueueModuleOptions;
    this.logger  = logger ? logger.child('QueueService') : null;
  }

  // ─── Lifecycle ────────────────────────────────────────────────────────────

  async onApplicationBootstrap(): Promise<void> {
    await this.adapter.onInit?.();
    this.logger?.debug('QueueService initialised');
  }

  async onApplicationShutdown(): Promise<void> {
    this.logger?.debug('QueueService shutting down');
    await this.adapter.onDestroy?.();
    this.workerRegistry.clear();
  }

  // ─── Enqueueing ───────────────────────────────────────────────────────────

  async add<P>(job: IBaseJob<P>): Promise<void> {
    await this.adapter.add(job);

    this.logger?.info('Job added', {
      jobId:         job.jobId,
      queueName:     job.queueName,
      jobName:       job.jobName,
      delayMs:       job.delayMs,
      correlationId: job.correlationId,
      requestId:     job.requestId,
    });

    await this.invokeHook('onJobAdded', job as unknown as ProcessingJob);
  }

  async addMany<P>(jobs: IBaseJob<P>[]): Promise<void> {
    await this.adapter.addMany(jobs);
    this.logger?.info(`${jobs.length} jobs added`, {
      count:      jobs.length,
      queueNames: [...new Set(jobs.map((j) => j.queueName))],
    });
    for (const job of jobs) {
      await this.invokeHook('onJobAdded', job as unknown as ProcessingJob);
    }
  }

  async addDelayed<P>(job: IBaseJob<P>, delayMs: number): Promise<void> {
    const adjusted: IBaseJob<P> = job.delayMs === delayMs
      ? job
      : new BaseJob<P>({
          queueName: job.queueName,
          jobName:   job.jobName,
          payload:   job.payload,
          options: {
            delayMs,
            maxAttempts:   job.maxAttempts,
            priority:      job.priority,
            timeoutMs:     job.timeoutMs,
            metadata:      job.metadata,
            correlationId: job.correlationId,
            requestId:     job.requestId,
            actorId:       job.actorId,
            version:       job.version,
            jobId:         job.jobId,
          },
        });
    return this.add(adjusted);
  }

  async schedule<P>(
    queueName: QueueName,
    jobName:   JobName,
    payload:   P,
    options?:  JobOptions,
  ): Promise<string> {
    const job = new BaseJob<P>({ queueName, jobName, payload, options });
    await this.add(job);
    return job.jobId;
  }

  // ─── Worker Registration ──────────────────────────────────────────────────

  process<P>(
    queueName: QueueName,
    handler:   WorkerHandler<P>,
    options?: { jobName?: JobName; label?: string },
  ): string {
    const handlerId = generateJobId();

    const wrappedHandler: WorkerHandler<P> = async (job) => {
      // M1 FIX: Guard against null queueCtx — only run context propagation when
      // QueueContextService is properly injected via DI (not a stray new instance).
      const runInContext = <T>(fn: () => T): T => {
        if (!this.queueCtx) return fn();

        const store = {
          correlationId: job.correlationId,
          requestId:     job.requestId,
          actorId:       job.actorId,
          jobId:         job.jobId,
          queueName:     job.queueName,
          jobName:       job.jobName,
        };

        return this.queueCtx.run(
          store,
          () =>
            this.eventCtx
              ? this.eventCtx.run(
                  {
                    correlationId: job.correlationId,
                    requestId:     job.requestId,
                    actorId:       job.actorId,
                  },
                  fn,
                )
              : fn(),
        );
      };

      return runInContext(async () => {
        this.logger?.debug('Job started', {
          jobId:        job.jobId,
          queueName:    job.queueName,
          jobName:      job.jobName,
          attempt:      job.attemptsMade,
          correlationId: job.correlationId,
          requestId:    job.requestId,
        });

        await this.invokeHook('onJobStarted', job);

        try {
          const result = await handler(job);

          this.logger?.info('Job completed', {
            jobId:     job.jobId,
            queueName: job.queueName,
            jobName:   job.jobName,
            attempt:   job.attemptsMade,
          });

          await this.invokeHook('onJobCompleted', job, undefined, result as JobResult | void);
          await this.emitLifecycleEvent('queue.job.completed', job);

          return result;
        } catch (error: unknown) {
          this.logger?.error('Job failed', error, {
            jobId:       job.jobId,
            queueName:   job.queueName,
            jobName:     job.jobName,
            attempt:     job.attemptsMade,
            maxAttempts: job.maxAttempts,
          });

          await this.invokeHook('onJobFailed', job, error);
          await this.emitLifecycleEvent('queue.job.failed', job, { error: String(error) });

          throw error;
        }
      });
    };

    this.adapter.registerWorker<P>(
      queueName,
      options?.jobName,
      wrappedHandler,
      handlerId,
    );

    this.workerRegistry.set(handlerId, {
      handlerId,
      queueName,
      jobName:      options?.jobName,
      registeredAt: isoNow(),
      label:        options?.label,
    });

    this.logger?.debug('Worker registered', {
      handlerId,
      queueName,
      jobName: options?.jobName ?? '*',
      label:   options?.label,
    });

    return handlerId;
  }

  deregisterWorker(handlerId: string): void {
    this.adapter.deregisterWorker(handlerId);
    this.workerRegistry.delete(handlerId);
    this.logger?.debug('Worker deregistered', { handlerId });
  }

  // ─── Queue Control ────────────────────────────────────────────────────────

  async pause(queueName: QueueName): Promise<void> {
    await this.adapter.pause(queueName);
    this.logger?.info('Queue paused', { queueName });
  }

  async resume(queueName: QueueName): Promise<void> {
    await this.adapter.resume(queueName);
    this.logger?.info('Queue resumed', { queueName });
  }

  // ─── Job Management ───────────────────────────────────────────────────────

  async getJob<P>(jobId: string): Promise<IBaseJob<P> | undefined> {
    return this.adapter.getJob<P>(jobId);
  }

  async remove(jobId: string): Promise<boolean> {
    const removed = await this.adapter.remove(jobId);
    if (removed) this.logger?.debug('Job removed', { jobId });
    return removed;
  }

  async cancel(jobId: string): Promise<boolean> {
    const jobSnapshot = await this.adapter.getJob(jobId);

    const cancelled = await this.adapter.cancel(jobId);
    if (cancelled) {
      this.logger?.info('Job cancelled', { jobId });
      const job = jobSnapshot ?? await this.adapter.getJob(jobId);
      if (job) await this.invokeHook('onJobCancelled', job as unknown as ProcessingJob);
    }
    return cancelled;
  }

  async retry(jobId: string): Promise<boolean> {
    const retried = await this.adapter.retry(jobId);
    if (retried) {
      this.logger?.info('Job manually retried', { jobId });
      const job = await this.adapter.getJob(jobId);
      if (job) {
        await this.invokeHook('onJobRetried', job as unknown as ProcessingJob, undefined, undefined, job.attemptsMade);
        await this.emitLifecycleEvent('queue.job.retried', job);
      }
    }
    return retried;
  }

  // ─── Diagnostics ──────────────────────────────────────────────────────────

  async getQueueStats(queueName?: QueueName): Promise<QueueStats[]> {
    return this.adapter.getQueueStats(queueName);
  }

  async getHealthSnapshot(): Promise<QueueHealthSnapshot> {
    return this.adapter.getHealthSnapshot();
  }

  listWorkers(): IWorkerRecord[] {
    return [...this.workerRegistry.values()];
  }

  async listJobs<P>(filter: JobFilter): Promise<IBaseJob<P>[]> {
    return this.adapter.listJobs<P>(filter);
  }

  serialize<P>(job: IBaseJob<P>): string {
    return serializeJob(job);
  }

  // ─── Dead Letter Queue ────────────────────────────────────────────────────

  async listDeadLetterJobs<P>(queueName?: QueueName): Promise<IBaseJob<P>[]> {
    if (this.isDeadLetterCapable(this.adapter)) {
      return this.adapter.listDeadLetterJobs<P>(queueName);
    }
    return [];
  }

  async redrive(jobId: string): Promise<boolean> {
    if (!this.isDeadLetterCapable(this.adapter)) {
      this.logger?.warn('redrive() called but adapter does not support DLQ', { jobId });
      return false;
    }

    const redriven = await this.adapter.redriveFromDeadLetter(jobId);

    if (redriven) {
      this.logger?.info('Job redriven from DLQ', { jobId });
    }

    return redriven;
  }

  // ─── Hooks ────────────────────────────────────────────────────────────────

  private async invokeHook(
    hookName: 'onJobAdded' | 'onJobStarted' | 'onJobCancelled',
    job:      ProcessingJob,
  ): Promise<void>;
  private async invokeHook(
    hookName: 'onJobCompleted',
    job:      ProcessingJob,
    error?:   undefined,
    result?:  JobResult | void,
  ): Promise<void>;
  private async invokeHook(
    hookName: 'onJobFailed',
    job:      ProcessingJob,
    error?:   unknown,
  ): Promise<void>;
  private async invokeHook(
    hookName: 'onJobRetried',
    job:      ProcessingJob,
    error?:   undefined,
    result?:  undefined,
    attempt?: number,
  ): Promise<void>;
  private async invokeHook(
    hookName: keyof NonNullable<QueueModuleOptions['hooks']>,
    job:      ProcessingJob,
    error?:   unknown,
    result?:  JobResult | void,
    attempt?: number,
  ): Promise<void> {
    const hook = this.options.hooks?.[hookName];
    if (!hook) return;

    try {
      if (hookName === 'onJobCompleted') {
        await (hook as NonNullable<QueueModuleOptions['hooks']>['onJobCompleted'])?.(
          job,
          (result ?? { success: true }) as JobResult,
        );
      } else if (hookName === 'onJobFailed') {
        await (hook as NonNullable<QueueModuleOptions['hooks']>['onJobFailed'])?.(job, error);
      } else if (hookName === 'onJobRetried') {
        await (hook as NonNullable<QueueModuleOptions['hooks']>['onJobRetried'])?.(
          job,
          attempt ?? job.attemptsMade,
        );
      } else {
        await (hook as NonNullable<QueueModuleOptions['hooks']>['onJobAdded'])?.(job);
      }
    } catch {
      // hooks must never crash the job lifecycle
    }
  }

  // ─── Events integration ───────────────────────────────────────────────────

  private async emitLifecycleEvent(
    eventName: string,
    job:       Pick<IBaseJob, 'jobId' | 'jobName' | 'queueName' | 'correlationId' | 'requestId' | 'actorId'>,
    extra?:    Record<string, unknown>,
  ): Promise<void> {
    if (!this.events) return;

    try {
      await this.events.publish({
        eventId:       generateJobId(),
        eventName:     eventName as string & Record<never, never>,
        occurredAt:    isoNow(),
        source:        'queue-module',
        version:       1,
        payload:       { jobId: job.jobId, jobName: job.jobName, queueName: job.queueName, ...extra },
        correlationId: job.correlationId,
        requestId:     job.requestId,
        actorId:       job.actorId,
      });
    } catch {
      // Event publishing failure must never affect job lifecycle
    }
  }

  // ─── Type narrowing ───────────────────────────────────────────────────────

  private isDeadLetterCapable(
    adapter: QueueAdapter,
  ): adapter is QueueAdapter & IDeadLetterCapableAdapter {
    return (
      typeof (adapter as unknown as IDeadLetterCapableAdapter).sendToDeadLetter === 'function' &&
      typeof (adapter as unknown as IDeadLetterCapableAdapter).listDeadLetterJobs === 'function'
    );
  }
}
