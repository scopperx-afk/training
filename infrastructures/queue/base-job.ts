import { IBaseJob, IBaseJobInit } from './queue.interface';
import {
  QueueName,
  JobName,
  JobStatus,
  JobPriority,
  JobMetadata,
  JobOptions,
} from './queue.types';
import {
  DEFAULT_PRIORITY,
  DEFAULT_DELAY_MS,
  DEFAULT_MAX_ATTEMPTS,
} from './queue.constants';
import { generateJobId, isoNow, normalizeJobOptions, createQueueName, createJobName } from './queue.utils';
export class BaseJob<P = unknown> implements IBaseJob<P> {
  readonly jobId:         string;
  readonly queueName:     QueueName;
  readonly jobName:       JobName;
  readonly payload:       P;
  readonly status:        JobStatus;
  readonly attemptsMade:  number;
  readonly maxAttempts:   number;
  readonly priority:      JobPriority;
  readonly delayMs:       number;
  readonly timeoutMs?:    number;
  readonly version:       number;
  readonly createdAt:     string;
  readonly scheduledAt?:  string;
  readonly processedAt?:  string;
  readonly completedAt?:  string;
  readonly failedAt?:     string;
  readonly metadata?:     JobMetadata;
  readonly correlationId?: string;
  readonly requestId?:    string;
  readonly actorId?:      string;

  constructor(init: IBaseJobInit<P>) {
    const opts = normalizeJobOptions(init.options);

    this.jobId         = opts.jobId      ?? init.jobId   ?? generateJobId();
    this.createdAt     = init.createdAt  ?? isoNow();
    this.queueName     = init.queueName;
    this.jobName       = init.jobName;
    this.payload       = init.payload;
    this.status        = 'pending';
    this.attemptsMade  = 0;
    this.maxAttempts   = opts.maxAttempts;
    this.priority      = opts.priority;
    this.delayMs       = opts.delayMs;
    this.timeoutMs     = opts.timeoutMs;
    this.version       = opts.version;
    this.metadata      = opts.metadata;
    this.correlationId = opts.correlationId;
    this.requestId     = opts.requestId;
    this.actorId       = opts.actorId;

    // If a delay is configured the job is born in 'scheduled' state
    if (this.delayMs > 0) {
      (this as { status: JobStatus }).status      = 'scheduled';
      (this as { scheduledAt?: string }).scheduledAt =
        new Date(Date.now() + this.delayMs).toISOString();
    }

    // Shallow-freeze: handlers cannot accidentally mutate shared job objects.
    // Deep-freeze is intentionally skipped — too expensive at scale.
    Object.freeze(this);
  }

  /**
   * Returns a plain serialisable representation — safe for JSON.stringify,
   * queue message bodies, and database persistence.
   */
  toJSON(): IBaseJob<P> {
    return {
      jobId:         this.jobId,
      queueName:     this.queueName,
      jobName:       this.jobName,
      payload:       this.payload,
      status:        this.status,
      attemptsMade:  this.attemptsMade,
      maxAttempts:   this.maxAttempts,
      priority:      this.priority,
      delayMs:       this.delayMs,
      timeoutMs:     this.timeoutMs,
      version:       this.version,
      createdAt:     this.createdAt,
      scheduledAt:   this.scheduledAt,
      processedAt:   this.processedAt,
      completedAt:   this.completedAt,
      failedAt:      this.failedAt,
      metadata:      this.metadata,
      correlationId: this.correlationId,
      requestId:     this.requestId,
      actorId:       this.actorId,
    };
  }

  toString(): string {
    return `[${this.queueName}/${this.jobName} ${this.jobId} status=${this.status}]`;
  }
}
export function createJob<P = unknown>(
  queueName: QueueName,
  jobName:   JobName,
  payload:   P,
  options?:  JobOptions,
): BaseJob<P> {
  return new BaseJob<P>({ queueName, jobName, payload, options });
}
