// ─── Module ───────────────────────────────────────────────────────────────────
export { QueueModule }                            from './queue.module';
export type { QueueModuleAsyncOptions }           from './queue.module';

// ─── Services ────────────────────────────────────────────────────────────────
export { QueueService }                           from './queue.service';
export { QUEUE_LOGGER_TOKEN, QUEUE_EVENTS_TOKEN, QUEUE_EVENT_CONTEXT_TOKEN } from './queue.service';
export { QueueContextService }                    from './queue.context';
export type { JobAsyncStore }                     from './queue.context';

// ─── Adapters ────────────────────────────────────────────────────────────────
export { QueueAdapter }                           from './queue.adapter';
export { InMemoryQueueAdapter, QueueFullError }   from './in-memory-queue.adapter';
export { BullMQQueueAdapter }                     from './bullmq-queue.adapter';
export { BULLMQ_REDIS_CLIENT } from '../cachemanger/redis/redis.tokens';

// ─── Concurrency + DLQ infrastructure ────────────────────────────────────────
export { Semaphore, SemaphoreRegistry }           from './queue.semaphore';
export { DeadLetterQueue }                        from './queue.dlq';
export type { DLQEntry }                          from './queue.dlq';

// ─── Base job & factory ───────────────────────────────────────────────────────
export { BaseJob, createJob }                     from './base-job';

// ─── Decorators (metadata writers only) ──────────────────────────────────────
export {
  ProcessJob, QueueSource, getQueueSource,
}                                                 from './queue.decorator';
export type { ProcessJobOptions, ProcessJobMetadata } from './queue.decorator';

// ─── Explorer (bootstrap scanner) ────────────────────────────────────────────
export { QueueProcessorExplorer }                 from './queue.explorer';

// ─── Observability ────────────────────────────────────────────────────────────
export { QueueMetrics }                           from './queue.metrics';
export type { QueueMetricsOptions }               from './queue.metrics';

export { QueueHealthIndicator }                   from './queue.health';
export type { QueueHealthOptions }                from './queue.health';

export { QueueScheduler }                         from './queue.scheduler';

// ─── Validation ───────────────────────────────────────────────────────────────
export { validateQueueModuleOptions }             from './queue.schema';
export type { ValidatedQueueModuleOptions }       from './queue.schema';

// ─── Interfaces ───────────────────────────────────────────────────────────────
export type {
  IBaseJob, IBaseJobInit, IQueueAdapter,
  IWorkerRecord, IDeadLetterCapableAdapter,
}                                                 from './queue.interface';

// ─── Types ────────────────────────────────────────────────────────────────────
export type {
  QueueName, JobName, JobStatus, JobPriority, JobMetadata,
  BackoffStrategy, BackoffConfig, JobOptions, JobResult,
  WorkerHandler, ProcessingJob, QueueStats, QueueHealthSnapshot,
  QueueModuleOptions, WorkerErrorContext, QueueHooks, JobFilter,
}                                                 from './queue.types';
export { JobPriorityLevel }                       from './queue.types';

// ─── Constants ────────────────────────────────────────────────────────────────
export {
  QUEUE_MODULE_OPTIONS, PROCESS_JOB_METADATA_KEY,
  DEFAULT_MAX_ATTEMPTS, DEFAULT_PRIORITY, DEFAULT_DELAY_MS, DEFAULT_BACKOFF,
  QUEUE_NAME_SEPARATOR, WILDCARD_JOB_NAME, SYSTEM_QUEUES, JOB_STATUS_ORDINAL,
}                                                 from './queue.constants';
export type { SystemQueueName }                   from './queue.constants';

// ─── Utilities ────────────────────────────────────────────────────────────────
export {
  createQueueName, createJobName, workerRegistryKey,
  normalizeJobOptions, calculateBackoffDelay,
  isRetryableError, shouldRetry, isBaseJob, validateJobShape,
  serializeJob, deserializeJob, safeSerialize, mergeJobMetadata,
  generateJobId, isoNow,
}                                                 from './queue.utils';
