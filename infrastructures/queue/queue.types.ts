// ─── Job Identity ─────────────────────────────────────────────────────────────

/**
 * Branded string type — forces queue names through `createQueueName()` or
 * an explicit cast, preventing raw strings at call sites.
 */
export type QueueName = string & { readonly __brand: 'QueueName' };

/**
 * Branded string type for job names within a queue.
 * e.g.  'send-email', 'resize-image', 'sync-inventory'
 */
export type JobName = string & { readonly __brand: 'JobName' };

// ─── Job Status ────────────────────────────────────────────────────────────────

/**
 * The complete lifecycle a job can move through.
 *
 * pending     → created, waiting to be dispatched
 * scheduled   → created with a future delay, waiting for timer
 * processing  → currently running inside a worker handler
 * completed   → finished successfully
 * failed      → exhausted all retry attempts
 * cancelled   → explicitly cancelled before completion
 */
export type JobStatus =
  | 'pending'
  | 'scheduled'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'cancelled';

// ─── Priority ─────────────────────────────────────────────────────────────────

/**
 * Job priority — lower number = higher urgency.
 * The in-memory adapter dispatches by insertion order, not priority.
 * Future BullMQ/SQS adapters will honour this for real prioritisation.
 */
export type JobPriority = 1 | 2 | 3 | 4 | 5;

export const JobPriorityLevel = {
  CRITICAL: 1 as JobPriority,
  HIGH:     2 as JobPriority,
  NORMAL:   3 as JobPriority,
  LOW:      4 as JobPriority,
  MINIMAL:  5 as JobPriority,
} as const;

// ─── Backoff ──────────────────────────────────────────────────────────────────

/**
 * fixed       — retry delay is constant:  baseDelayMs × 1
 * exponential — delay doubles each time:  baseDelayMs × 2^(attempt-1)
 * linear      — delay grows linearly:     baseDelayMs × attempt
 */
export type BackoffStrategy = 'fixed' | 'exponential' | 'linear';

export interface BackoffConfig {
  /** Base delay in milliseconds before the first retry. @default 1000 */
  baseDelayMs:  number;
  /** Maximum delay cap — prevents exponential from growing unbounded. @default 30000 */
  maxDelayMs:   number;
  /** Backoff calculation strategy. @default 'exponential' */
  strategy:     BackoffStrategy;
  /** Adds ±jitterMs random offset to prevent retry storms. @default 0 */
  jitterMs?:    number;
}

// ─── Job Metadata ─────────────────────────────────────────────────────────────

/** Open-ended metadata bag — keep it non-sensitive. */
export type JobMetadata = Record<string, unknown>;

// ─── Job Options ──────────────────────────────────────────────────────────────

/**
 * Options accepted by QueueService.add() / schedule().
 * All fields are optional — the service fills in defaults.
 */
export interface JobOptions {
  /**
   * Milliseconds to wait before the job becomes eligible for processing.
   * 0 means process immediately.
   * @default 0
   */
  delayMs?: number;

  /**
   * Maximum number of times the job will be attempted (including the first).
   * @default 3
   */
  maxAttempts?: number;

  /**
   * Backoff configuration for retries.
   * Defaults to exponential backoff with 1s base, 30s cap.
   */
  backoff?: Partial<BackoffConfig>;

  /**
   * Job priority — honoured by adapters that support it (BullMQ, SQS FIFO).
   * @default 3 (NORMAL)
   */
  priority?: JobPriority;

  /**
   * Wall-clock timeout per attempt in milliseconds.
   * The in-memory adapter does NOT enforce timeouts — future adapters will.
   * @default undefined (no timeout)
   */
  timeoutMs?: number;

  /**
   * Arbitrary metadata attached to the job — for routing, filtering, audit.
   */
  metadata?: JobMetadata;

  /**
   * Propagated from the originating request or event.
   * Travels with the job so workers can log with the correct request context.
   */
  correlationId?: string;
  requestId?:     string;
  actorId?:       string;

  /**
   * Schema version — increment when the payload shape changes.
   * Workers can gate on this for backward compatibility.
   * @default 1
   */
  version?: number;

  /**
   * Override the auto-generated job ID.
   * Useful for idempotency — re-enqueueing with the same ID is a no-op
   * in adapters that support deduplication (BullMQ jobId deduplication).
   */
  jobId?: string;
}

// ─── Job Result ───────────────────────────────────────────────────────────────

/**
 * Returned by worker handlers to carry optional output data back to the caller.
 * Handlers may also return void — both are supported.
 */
export interface JobResult<R = unknown> {
  success: boolean;
  output?: R;
  error?:  unknown;
}

// ─── Worker Handler ───────────────────────────────────────────────────────────

/**
 * The function signature every worker handler must implement.
 * Receives the fully typed job — including payload, metadata, and context.
 */
export type WorkerHandler<P = unknown, R = unknown> = (
  job: ProcessingJob<P>,
) => void | Promise<void | JobResult<R>>;

/**
 * The job shape delivered to a worker handler during processing.
 * Extends the full job envelope with the current attempt number.
 */
export type ProcessingJob<P = unknown> = Readonly<{
  jobId:         string;
  queueName:     QueueName;
  jobName:       JobName;
  payload:       P;
  attemptsMade:  number;
  maxAttempts:   number;
  priority:      JobPriority;
  delayMs:       number;
  timeoutMs?:    number;
  metadata?:     JobMetadata;
  correlationId?: string;
  requestId?:    string;
  actorId?:      string;
  version:       number;
  createdAt:     string;
  scheduledAt?:  string;
  processedAt?:  string;
}>;

// ─── Queue Stats ──────────────────────────────────────────────────────────────

export interface QueueStats {
  queueName:  QueueName;
  pending:    number;
  scheduled:  number;
  processing: number;
  completed:  number;
  failed:     number;
  cancelled:  number;
  total:      number;
}

export interface QueueHealthSnapshot {
  queues:         QueueStats[];
  totalWorkers:   number;
  pausedQueues:   QueueName[];
  capturedAt:     string;
}

// ─── Module Configuration ─────────────────────────────────────────────────────

export interface QueueModuleOptions {
  /**
   * Default maximum attempts for all jobs unless overridden per-job.
   * @default 3
   */
  defaultMaxAttempts?: number;

  /**
   * Default backoff configuration for all jobs.
   */
  defaultBackoff?: Partial<BackoffConfig>;

  /**
   * Default job priority.
   * @default 3 (NORMAL)
   */
  defaultPriority?: JobPriority;

  /**
   * When true, worker errors are caught and reported via onWorkerError.
   * When false, worker errors propagate — useful for strict test environments.
   * @default true
   */
  safeWorkers?: boolean;

  /**
   * Called when a worker throws and safeWorkers is true.
   * Wire up your LoggerService or Sentry here.
   */
  onWorkerError?: (ctx: WorkerErrorContext) => void;

  /**
   * Optional hooks for observability — job lifecycle events.
   */
  hooks?: QueueHooks;

  // ─── Concurrency ──────────────────────────────────────────────────────────

  /**
   * Maximum number of jobs that can run concurrently across ALL queues.
   * Each queue can override with `concurrencyPerQueue`.
   *
   * In-memory adapter enforces this via a semaphore.
   * BullMQ adapter passes this directly to the Worker `concurrency` option.
   *
   * @default 10
   */
  concurrency?: number;

  /**
   * Per-queue concurrency overrides.
   * Key = queueName, value = max concurrent jobs for that queue.
   *
   * Example:
   *   concurrencyPerQueue: {
   *     'media.processing': 2,   // CPU-heavy — limit to 2
   *     'notifications.email': 50, // I/O-bound — allow 50
   *   }
   */
  concurrencyPerQueue?: Record<string, number>;

  // ─── Backpressure ─────────────────────────────────────────────────────────

  /**
   * Maximum number of jobs that can be stored in a single queue.
   * When a queue reaches this limit, add() throws QueueFullError.
   *
   * Use this to prevent unbounded memory growth when producers
   * outpace consumers.
   *
   * @default Infinity (no limit)
   */
  maxQueueSize?: number;

  // ─── Visibility Timeout ───────────────────────────────────────────────────

  /**
   * Milliseconds after which a job that is stuck in 'processing' state
   * (worker died without completing) is returned to 'pending' and re-queued.
   *
   * This mimics the SQS Visibility Timeout pattern.
   * The in-memory adapter checks this on a periodic sweep.
   *
   * Set to 0 to disable (default: 0).
   * Recommended: 2× your expected p99 job duration.
   *
   * @default 0 (disabled)
   */
  visibilityTimeoutMs?: number;

  /**
   * How often (ms) the visibility-timeout sweep runs.
   * Only relevant when visibilityTimeoutMs > 0.
   * @default 30_000
   */
  visibilitySweepIntervalMs?: number;

  // ─── Dead Letter Queue ────────────────────────────────────────────────────

  /**
   * When true, permanently-failed jobs are moved to an in-process DLQ
   * instead of being left in 'failed' state.
   *
   * Failed jobs can be inspected via QueueService.listDeadLetterJobs()
   * and replayed via QueueService.redrive().
   *
   * @default false
   */
  enableDeadLetterQueue?: boolean;

  /**
   * Maximum number of jobs the in-process DLQ can hold.
   * Oldest entries are evicted when the limit is exceeded.
   * @default 1000
   */
  maxDeadLetterSize?: number;

  // ─── Production Guard ─────────────────────────────────────────────────────

  /**
   * When NODE_ENV=production and InMemoryQueueAdapter is used, the module
   * throws an error at initialization to prevent accidental production use
   * of a non-durable adapter.
   *
   * Set to false to opt out of this protection (e.g., single-node MVP,
   * integration tests running in a "production" environment).
   *
   * @default true (throws in production)
   */
  warnInMemoryInProduction?: boolean;
}

// ─── Worker Error Context ─────────────────────────────────────────────────────

export interface WorkerErrorContext {
  jobId:        string;
  queueName:    QueueName;
  jobName:      JobName;
  attemptsMade: number;
  maxAttempts:  number;
  error:        unknown;
  willRetry:    boolean;
  occurredAt:   string;
}

// ─── Queue Hooks ──────────────────────────────────────────────────────────────

/**
 * Optional hooks for cross-cutting concerns.
 * Add audit logging, metrics, distributed tracing spans, etc. here.
 * Errors thrown in hooks are silently swallowed.
 */
export interface QueueHooks {
  onJobAdded?:     (job: ProcessingJob)                         => void | Promise<void>;
  onJobStarted?:   (job: ProcessingJob)                         => void | Promise<void>;
  onJobCompleted?: (job: ProcessingJob, result: JobResult)      => void | Promise<void>;
  onJobFailed?:    (job: ProcessingJob, error: unknown)         => void | Promise<void>;
  onJobRetried?:   (job: ProcessingJob, attempt: number)        => void | Promise<void>;
  onJobCancelled?: (job: ProcessingJob)                         => void | Promise<void>;
}

// ─── Job Filter ───────────────────────────────────────────────────────────────

export interface JobFilter {
  queueName?: QueueName;
  jobName?:   JobName;
  status?:    JobStatus;
  actorId?:   string;
  limit?:     number;
}
