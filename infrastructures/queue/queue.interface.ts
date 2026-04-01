import {
  QueueName,
  JobName,
  JobStatus,
  JobPriority,
  JobMetadata,
  JobOptions,
  JobResult,
  WorkerHandler,
  QueueStats,
  QueueHealthSnapshot,
  JobFilter,
} from './queue.types';

// ─── Base Job Shape ───────────────────────────────────────────────────────────
export interface IBaseJob<P = unknown> {
  /** Globally unique job identifier (UUID v4). Auto-generated if not provided. */
  readonly jobId:         string;

  /** The queue this job belongs to. */
  readonly queueName:     QueueName;

  /** Logical name of the work to be done — used for handler routing. */
  readonly jobName:       JobName;

  /** Domain-specific data the worker needs to do its work. */
  readonly payload:       P;

  /** Current lifecycle status. */
  readonly status:        JobStatus;

  /** How many times this job has been attempted (including the current). */
  readonly attemptsMade:  number;

  /** Maximum attempts before the job is marked failed. */
  readonly maxAttempts:   number;

  /** Job priority — lower = more urgent. */
  readonly priority:      JobPriority;

  /** Milliseconds to wait before first dispatch. 0 = immediate. */
  readonly delayMs:       number;

  /** Optional per-attempt timeout in milliseconds. */
  readonly timeoutMs?:    number;

  /** When the job was created. ISO-8601. */
  readonly createdAt:     string;

  /** When the job is scheduled to become eligible. ISO-8601. */
  readonly scheduledAt?:  string;

  /** When the most recent attempt started. ISO-8601. */
  readonly processedAt?:  string;

  /** When the job completed successfully. ISO-8601. */
  readonly completedAt?:  string;

  /** When the job was permanently failed (all retries exhausted). ISO-8601. */
  readonly failedAt?:     string;

  /** Arbitrary non-domain metadata (routing hints, feature flags, etc.). */
  readonly metadata?:     JobMetadata;

  /**
   * Context propagated from the originating request or event.
   * Travels with the job so workers can log with the correct context.
   */
  readonly correlationId?: string;
  readonly requestId?:     string;
  readonly actorId?:       string;

  /**
   * Schema version — workers gate on this for backward compatibility.
   * @default 1
   */
  readonly version: number;
}

// ─── Constructor Init Shape ───────────────────────────────────────────────────

/**
 * Input shape for BaseJob constructor.
 * jobId and createdAt are auto-generated if not provided.
 */
export interface IBaseJobInit<P> {
  queueName:      QueueName;
  jobName:        JobName;
  payload:        P;
  options?:       JobOptions;
  /** Override auto-generated ID (for idempotency / replay). */
  jobId?:         string;
  /** Override auto-generated timestamp (for replay). */
  createdAt?:     string;
}

// ─── Queue Adapter Contract ───────────────────────────────────────────────────

export interface IQueueAdapter {
  /** Enqueue a job for immediate (or delayed) processing. */
  add<P>(job: IBaseJob<P>): Promise<void>;

  /** Enqueue multiple jobs — best-effort ordering, atomic in supporting adapters. */
  addMany<P>(jobs: IBaseJob<P>[]): Promise<void>;

  /** Retrieve a job by ID. Returns undefined if not found. */
  getJob<P>(jobId: string): Promise<IBaseJob<P> | undefined>;

  /** List jobs matching the given filter. */
  listJobs<P>(filter: JobFilter): Promise<IBaseJob<P>[]>;

  /** Permanently remove a job from the queue. */
  remove(jobId: string): Promise<boolean>;

  /** Cancel a pending or scheduled job. Has no effect on processing/completed/failed jobs. */
  cancel(jobId: string): Promise<boolean>;

  /**
   * Re-enqueue a failed or cancelled job for another attempt.
   * Resets attemptsMade and status.
   */
  retry(jobId: string): Promise<boolean>;

  /** Register a worker handler for a queue (and optionally a specific job name). */
  registerWorker<P>(
    queueName:  QueueName,
    jobName:    JobName | undefined,
    handler:    WorkerHandler<P>,
    handlerId:  string,
  ): void;

  /** Deregister a worker by its handlerId. */
  deregisterWorker(handlerId: string): void;

  /** Pause job dispatch for a queue — already-processing jobs continue. */
  pause(queueName: QueueName): Promise<void>;

  /** Resume job dispatch for a paused queue. */
  resume(queueName: QueueName): Promise<void>;

  /** Returns stats for a specific queue (or all if omitted). */
  getQueueStats(queueName?: QueueName): Promise<QueueStats[]>;

  /** Returns a full health snapshot across all queues. */
  getHealthSnapshot(): Promise<QueueHealthSnapshot>;

  /**
   * Lifecycle hook — called at application bootstrap.
   * Adapters that need connection setup (Redis, SQS) perform it here.
   */
  onInit?(): void | Promise<void>;

  /**
   * Lifecycle hook — called during graceful shutdown.
   * Adapters must drain in-flight jobs and close connections here.
   */
  onDestroy?(): void | Promise<void>;
}

// ─── Worker Registry Entry ────────────────────────────────────────────────────

/**
 * Diagnostic record for a registered worker handler.
 * Exposed via QueueService.listWorkers().
 */
export interface IWorkerRecord {
  /** Unique handler identifier assigned at registration. */
  handlerId:    string;

  queueName:    QueueName;

  /**
   * If set, this worker only handles jobs with the matching jobName.
   * If undefined, this worker handles ALL jobs in the queue.
   */
  jobName?:     JobName;

  registeredAt: string;

  /** Human-readable label — set by @ProcessJob or the caller. */
  label?:       string;
}

// ─── Dead-Letter Extension ────────────────────────────────────────────────────

export interface IDeadLetterCapableAdapter {
  sendToDeadLetter<P>(job: IBaseJob<P>, reason: unknown): Promise<void>;
  redriveFromDeadLetter(jobId: string): Promise<boolean>;
  listDeadLetterJobs<P>(queueName?: QueueName): Promise<IBaseJob<P>[]>;
}
