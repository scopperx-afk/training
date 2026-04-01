import { randomUUID } from 'crypto';
import { IBaseJob } from './queue.interface';
import {
  QueueName,
  JobName,
  JobPriority,
  BackoffConfig,
  JobOptions,
  JobMetadata,
  JobPriorityLevel,
} from './queue.types';
import {
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_PRIORITY,
  DEFAULT_DELAY_MS,
  DEFAULT_BACKOFF,
  QUEUE_NAME_SEPARATOR,
  WORKER_KEY_SEPARATOR,
  WILDCARD_JOB_NAME,
} from './queue.constants';

// ─── ID & Timestamp ───────────────────────────────────────────────────────────

export function generateJobId(): string {
  return randomUUID();
}

export function isoNow(): string {
  return new Date().toISOString();
}

// ─── Queue / Job Name Builders ────────────────────────────────────────────────

export function createQueueName(domain: string, ...segments: string[]): QueueName {
  const parts = [domain, ...segments];

  if (process.env.NODE_ENV !== 'production') {
    for (const part of parts) {
      if (!isValidNameSegment(part)) {
        throw new Error(
          `[QueueModule] Invalid queue name segment: "${part}". ` +
          `Segments must be lowercase alphanumeric with hyphens only. ` +
          `E.g. createQueueName('notifications', 'email')`,
        );
      }
    }
  }

  return parts.join(QUEUE_NAME_SEPARATOR) as QueueName;
}

export function createJobName(name: string): JobName {
  if (process.env.NODE_ENV !== 'production' && !isValidNameSegment(name)) {
    throw new Error(
      `[QueueModule] Invalid job name: "${name}". ` +
      `Job names must be lowercase alphanumeric with hyphens only.`,
    );
  }
  return name as JobName;
}

export function workerRegistryKey(
  queueName: QueueName,
  jobName?: JobName | undefined,
): string {
  return `${queueName}${WORKER_KEY_SEPARATOR}${jobName ?? WILDCARD_JOB_NAME}`;
}

// ─── Options Normalisation ────────────────────────────────────────────────────

export function normalizeJobOptions(
  options: JobOptions | undefined,
  moduleDefaults?: {
    defaultMaxAttempts?: number;
    defaultBackoff?:     Partial<BackoffConfig>;
    defaultPriority?:    JobPriority;
  },
): Required<Pick<JobOptions, 'delayMs' | 'maxAttempts' | 'priority' | 'version'>> &
  Omit<JobOptions, 'delayMs' | 'maxAttempts' | 'priority' | 'version'> & {
    backoff: BackoffConfig;
  } {
  const backoff: BackoffConfig = {
    ...DEFAULT_BACKOFF,
    ...moduleDefaults?.defaultBackoff,
    ...options?.backoff,
  };

  return {
    delayMs:      options?.delayMs      ?? DEFAULT_DELAY_MS,
    maxAttempts:  options?.maxAttempts  ?? moduleDefaults?.defaultMaxAttempts ?? DEFAULT_MAX_ATTEMPTS,
    priority:     options?.priority     ?? moduleDefaults?.defaultPriority    ?? DEFAULT_PRIORITY,
    version:      options?.version      ?? 1,
    backoff,
    timeoutMs:    options?.timeoutMs,
    metadata:     options?.metadata,
    correlationId: options?.correlationId,
    requestId:    options?.requestId,
    actorId:      options?.actorId,
    jobId:        options?.jobId,
  };
}

// ─── Backoff Calculation ──────────────────────────────────────────────────────

/**
 * calculateBackoffDelay(attemptsMade, config)
 *
 * Returns the number of milliseconds to wait before the next retry.
 * `attemptsMade` is the number of attempts that have ALREADY been made
 * (so on the first retry, attemptsMade = 1).
 *
 * Examples (baseDelayMs=1000, maxDelayMs=30000):
 *   fixed:       attempt 1→1000, 2→1000, 3→1000
 *   linear:      attempt 1→1000, 2→2000, 3→3000
 *   exponential: attempt 1→1000, 2→2000, 3→4000, 4→8000
 */
export function calculateBackoffDelay(
  attemptsMade: number,
  config:       BackoffConfig,
): number {
  const { baseDelayMs, maxDelayMs, strategy, jitterMs = 0 } = config;

  let delay: number;

  switch (strategy) {
    case 'fixed':
      delay = baseDelayMs;
      break;
    case 'linear':
      delay = baseDelayMs * attemptsMade;
      break;
    case 'exponential':
      delay = baseDelayMs * Math.pow(2, attemptsMade - 1);
      break;
    default:
      delay = baseDelayMs;
  }

  // Apply cap
  delay = Math.min(delay, maxDelayMs);

  // Apply jitter: random value in [-jitterMs/2, +jitterMs/2]
  if (jitterMs > 0) {
    delay += Math.floor((Math.random() - 0.5) * jitterMs);
    delay = Math.max(0, delay); // never negative
  }

  return delay;
}

// ─── Retry Logic ──────────────────────────────────────────────────────────────

/**
 * isRetryableError(error)
 *
 * Heuristic to determine whether a worker error should trigger a retry.
 *
 * Non-retryable by default:
 *   - Errors with `retryable: false` property
 *   - TypeError (programming error — unlikely to succeed on retry)
 *   - RangeError  (same)
 *
 * Everything else is considered retryable.
 * Override this in `onWorkerError` for domain-specific logic.
 */
export function isRetryableError(error: unknown): boolean {
  if (error !== null && typeof error === 'object') {
    const e = error as Record<string, unknown>;

    // Explicit opt-out
    if (e['retryable'] === false) return false;

    // Programming errors — retry won't help
    if (error instanceof TypeError) return false;
    if (error instanceof RangeError) return false;
    if (error instanceof SyntaxError) return false;
  }

  return true;
}

/**
 * shouldRetry(attemptsMade, maxAttempts, error)
 *
 * Returns true if the job should be retried.
 */
export function shouldRetry(
  attemptsMade: number,
  maxAttempts:  number,
  error:        unknown,
): boolean {
  return attemptsMade < maxAttempts && isRetryableError(error);
}

// ─── Validation ───────────────────────────────────────────────────────────────

/**
 * isBaseJob(value)
 *
 * Type guard — narrows an unknown value to IBaseJob<unknown>.
 * Used by adapters when deserialising from external sources (SQS, RabbitMQ).
 */
export function isBaseJob(value: unknown): value is IBaseJob<unknown> {
  if (typeof value !== 'object' || value === null) return false;

  const j = value as Record<string, unknown>;

  return (
    typeof j['jobId']       === 'string' && j['jobId'].length > 0     &&
    typeof j['queueName']   === 'string' && j['queueName'].length > 0 &&
    typeof j['jobName']     === 'string' && j['jobName'].length > 0   &&
    typeof j['status']      === 'string' &&
    typeof j['attemptsMade'] === 'number' &&
    typeof j['maxAttempts'] === 'number' &&
    typeof j['createdAt']   === 'string' &&
    'payload' in j
  );
}

/**
 * validateJobShape(job)
 *
 * Throws a descriptive error if the job is missing required fields.
 * Call this at adapter ingress points when receiving serialised jobs.
 */
export function validateJobShape(job: unknown): asserts job is IBaseJob<unknown> {
  if (isBaseJob(job)) return;

  if (typeof job !== 'object' || job === null) {
    throw new Error('[QueueModule] Job must be a non-null object.');
  }

  const j = job as Record<string, unknown>;
  const missing: string[] = [];

  if (typeof j['jobId']        !== 'string' || !j['jobId'])        missing.push('jobId');
  if (typeof j['queueName']    !== 'string' || !j['queueName'])    missing.push('queueName');
  if (typeof j['jobName']      !== 'string' || !j['jobName'])      missing.push('jobName');
  if (typeof j['status']       !== 'string')                        missing.push('status');
  if (typeof j['attemptsMade'] !== 'number')                        missing.push('attemptsMade');
  if (typeof j['maxAttempts']  !== 'number')                        missing.push('maxAttempts');
  if (typeof j['createdAt']    !== 'string' || !j['createdAt'])    missing.push('createdAt');
  if (!('payload' in j))                                             missing.push('payload');

  throw new Error(
    `[QueueModule] Invalid job shape. Missing or invalid fields: [${missing.join(', ')}]. ` +
    `Received: ${safeSerialize(job)}`,
  );
}

// ─── Serialisation ────────────────────────────────────────────────────────────

/**
 * serializeJob(job)
 *
 * Converts a job to a deterministic JSON string suitable for:
 *   - SQS / RabbitMQ / Kafka message bodies
 *   - Database-backed queue storage
 *   - Outbox pattern persistence
 *   - Audit logs
 *
 * Field order is stable for content-based deduplication.
 */
export function serializeJob<P>(job: IBaseJob<P>): string {
  const ordered: Record<string, unknown> = {
    jobId:        job.jobId,
    queueName:    job.queueName,
    jobName:      job.jobName,
    status:       job.status,
    attemptsMade: job.attemptsMade,
    maxAttempts:  job.maxAttempts,
    priority:     job.priority,
    delayMs:      job.delayMs,
    version:      job.version,
    createdAt:    job.createdAt,
    payload:      job.payload,
  };

  if (job.scheduledAt)   ordered['scheduledAt']  = job.scheduledAt;
  if (job.processedAt)   ordered['processedAt']  = job.processedAt;
  if (job.completedAt)   ordered['completedAt']  = job.completedAt;
  if (job.failedAt)      ordered['failedAt']     = job.failedAt;
  if (job.timeoutMs)     ordered['timeoutMs']    = job.timeoutMs;
  if (job.correlationId) ordered['correlationId'] = job.correlationId;
  if (job.requestId)     ordered['requestId']    = job.requestId;
  if (job.actorId)       ordered['actorId']      = job.actorId;

  if (job.metadata && Object.keys(job.metadata).length > 0) {
    ordered['metadata'] = job.metadata;
  }

  return JSON.stringify(ordered);
}

/**
 * deserializeJob<P>(json)
 *
 * Parses a JSON string back into a typed job envelope.
 * Validates shape after parsing — throws if malformed.
 * Used by external-queue adapters when reading messages from a broker.
 */
export function deserializeJob<P = unknown>(json: string): IBaseJob<P> {
  let parsed: unknown;

  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error(`[QueueModule] Failed to parse job JSON: ${json.slice(0, 200)}`);
  }

  validateJobShape(parsed);
  return parsed as IBaseJob<P>;
}

// ─── Safe Serialisation ───────────────────────────────────────────────────────

/**
 * safeSerialize(value, maxLength?)
 *
 * Best-effort JSON serialisation — never throws.
 * Truncates output to prevent log flooding.
 */
export function safeSerialize(value: unknown, maxLength = 500): string {
  try {
    const str = JSON.stringify(value, replacer);
    return str.length > maxLength ? str.slice(0, maxLength) + '…' : str;
  } catch {
    return String(value).slice(0, maxLength);
  }
}

function replacer(_key: string, value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Error)   return { name: value.name, message: value.message };
  return value;
}

// ─── Metadata Helpers ─────────────────────────────────────────────────────────

/**
 * mergeJobMetadata(base, override)
 *
 * Deep-merges two metadata objects.  override wins on key conflicts.
 * Never mutates its inputs.
 */
export function mergeJobMetadata(
  base?:     JobMetadata,
  override?: JobMetadata,
): JobMetadata | undefined {
  if (!base && !override) return undefined;
  return { ...(base ?? {}), ...(override ?? {}) };
}

// ─── Internal helpers ─────────────────────────────────────────────────────────

function isValidNameSegment(segment: string): boolean {
  return /^[a-z0-9][a-z0-9-]*$/.test(segment);
}
