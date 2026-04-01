import { BackoffConfig, JobPriority, JobPriorityLevel, QueueName } from './queue.types';

// ─── DI Tokens ────────────────────────────────────────────────────────────────

export const QUEUE_MODULE_OPTIONS = Symbol('QUEUE_MODULE_OPTIONS');
export const PROCESS_JOB_METADATA_KEY = 'queue:process_job';

// ─── Defaults ─────────────────────────────────────────────────────────────────

export const DEFAULT_MAX_ATTEMPTS:  number       = 3;
export const DEFAULT_PRIORITY:      JobPriority  = JobPriorityLevel.NORMAL;
export const DEFAULT_DELAY_MS:      number       = 0;
export const DEFAULT_SAFE_WORKERS:  boolean      = true;
export const DEFAULT_CONCURRENCY:   number       = 10;

export const DEFAULT_BACKOFF: BackoffConfig = {
  baseDelayMs: 1_000,
  maxDelayMs:  30_000,
  strategy:    'exponential',
  jitterMs:    0,
} as const;

// ─── Queue Name Separator ─────────────────────────────────────────────────────

export const QUEUE_NAME_SEPARATOR = '.' as const;
export const WORKER_KEY_SEPARATOR  = '::' as const;
export const WILDCARD_JOB_NAME = '*' as const;

// ─── System Queues ────────────────────────────────────────────────────────────

export const SYSTEM_QUEUES = {
  /** Dead-letter queue — receives permanently-failed jobs. */
  DEAD_LETTER: 'system.dead-letter' as QueueName,

  /** Scheduled relay — used by outbox-style adapters to relay stored jobs. */
  RELAY:       'system.relay'       as QueueName,
} as const;

export type SystemQueueName = (typeof SYSTEM_QUEUES)[keyof typeof SYSTEM_QUEUES];

// ─── Job Status Ordering ──────────────────────────────────────────────────────

export const JOB_STATUS_ORDINAL = {
  pending:    0,
  scheduled:  1,
  processing: 2,
  completed:  3,
  failed:     4,
  cancelled:  5,
} as const;

// ─── Processing Tick Interval ─────────────────────────────────────────────────

export const RESUME_FLUSH_DEBOUNCE_MS = 50;
