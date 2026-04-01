import { IBaseJob }  from './queue.interface';
import { QueueName } from './queue.types';
import { isoNow }    from './queue.utils';

// ─── DLQ entry ────────────────────────────────────────────────────────────────

export interface DLQEntry<P = unknown> {
  /** The full job envelope at the time of permanent failure. */
  job:          IBaseJob<P>;
  /** The last error that caused permanent failure. */
  lastError:    unknown;
  /** ISO-8601 timestamp when the job was moved to the DLQ. */
  deadLetteredAt: string;
  /** Human-readable error message for quick inspection. */
  errorMessage:   string;
}

// ─── DLQ store ────────────────────────────────────────────────────────────────

export class DeadLetterQueue {
  private readonly entries: DLQEntry[] = [];
  private readonly maxSize: number;

  constructor(maxSize = 1_000) {
    this.maxSize = maxSize;
  }

  // ─── Write ───────────────────────────────────────────────────────────────

  push<P>(job: IBaseJob<P>, error: unknown): void {
    const entry: DLQEntry<P> = {
      job,
      lastError:     error,
      deadLetteredAt: isoNow(),
      errorMessage:
        error instanceof Error
          ? `${error.name}: ${error.message}`
          : String(error),
    };

    this.entries.push(entry as DLQEntry);

    // Ring-buffer eviction — drop oldest when over capacity
    if (this.entries.length > this.maxSize) {
      this.entries.shift();
    }
  }

  // ─── Read ─────────────────────────────────────────────────────────────────

  list<P>(queueName?: QueueName): DLQEntry<P>[] {
    const all = this.entries as DLQEntry<P>[];
    return queueName ? all.filter((e) => e.job.queueName === queueName) : [...all];
  }

  find<P>(jobId: string): DLQEntry<P> | undefined {
    return this.entries.find((e) => e.job.jobId === jobId) as DLQEntry<P> | undefined;
  }

  size(): number {
    return this.entries.length;
  }

  // ─── Redrive ──────────────────────────────────────────────────────────────

  /**
   * Removes the entry from the DLQ and returns the job so the caller
   * can re-enqueue it.  Returns undefined if jobId is not in the DLQ.
   */
  redrive<P>(jobId: string): IBaseJob<P> | undefined {
    const idx = this.entries.findIndex((e) => e.job.jobId === jobId);
    if (idx === -1) return undefined;

    const [entry] = this.entries.splice(idx, 1);
    return entry.job as IBaseJob<P>;
  }

  /** Removes ALL entries for a given queue (or all entries if no queue specified). */
  purge(queueName?: QueueName): number {
    const before = this.entries.length;

    if (queueName) {
      const keep = this.entries.filter((e) => e.job.queueName !== queueName);
      this.entries.length = 0;
      this.entries.push(...keep);
    } else {
      this.entries.length = 0;
    }

    return before - this.entries.length;
  }
}
