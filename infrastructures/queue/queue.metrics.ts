import { Injectable } from '@nestjs/common';
import { QueueName, JobName, QueueHooks, ProcessingJob, JobResult } from './queue.types';

// ─── prom-client soft dependency ─────────────────────────────────────────────

type PromCounter = { inc(labels?: Record<string, string>): void };

// ─── Options ─────────────────────────────────────────────────────────────────

export interface QueueMetricsOptions {
  usePromClient?: boolean;
  prefix?:        string;
}

// ─── Metrics service ──────────────────────────────────────────────────────────

@Injectable()
export class QueueMetrics {
  private readonly prefix: string;

  private readonly inProcess = {
    added:        new Map<string, number>(),
    completed:    new Map<string, number>(),
    failed:       new Map<string, number>(),
    retried:      new Map<string, number>(),
    workerErrors: new Map<string, number>(),
    totalDurMs:   new Map<string, number>(),
    totalCount:   new Map<string, number>(),
  };

  private startTimes = new Map<string, number>(); // jobId → startMs

  private promAdded?:        PromCounter;
  private promCompleted?:    PromCounter;
  private promFailed?:       PromCounter;
  private promRetried?:      PromCounter;
  private promWorkerErrors?: PromCounter;

  constructor(options: QueueMetricsOptions = {}) {
    this.prefix = options.prefix ?? '';
    if (options.usePromClient) this.initPromClient();
  }

  // ─── Recording ─────────────────────────────────────────────────────────────

  recordAdded(queue: QueueName, job: JobName): void {
    const key = `${queue}::${job}`;
    this.promAdded
      ? this.promAdded.inc({ queue, job })
      : this.inc(this.inProcess.added, key);
  }

  recordStarted(jobId: string): void {
    this.startTimes.set(jobId, Date.now());
  }

  recordCompleted(queue: QueueName, job: JobName, jobId: string): void {
    const key = `${queue}::${job}`;
    this.promCompleted
      ? this.promCompleted.inc({ queue, job })
      : this.inc(this.inProcess.completed, key);

    const start = this.startTimes.get(jobId);
    if (start) {
      const dur = Date.now() - start;
      this.startTimes.delete(jobId);
      this.inProcess.totalDurMs.set(key, (this.inProcess.totalDurMs.get(key) ?? 0) + dur);
      this.inc(this.inProcess.totalCount, key);
    }
  }

  recordFailed(queue: QueueName, job: JobName): void {
    const key = `${queue}::${job}`;
    this.promFailed
      ? this.promFailed.inc({ queue, job })
      : this.inc(this.inProcess.failed, key);
  }

  recordRetried(queue: QueueName, job: JobName): void {
    const key = `${queue}::${job}`;
    this.promRetried
      ? this.promRetried.inc({ queue, job })
      : this.inc(this.inProcess.retried, key);
  }

  recordWorkerError(queue: QueueName, job: JobName): void {
    const key = `${queue}::${job}`;
    this.promWorkerErrors
      ? this.promWorkerErrors.inc({ queue, job })
      : this.inc(this.inProcess.workerErrors, key);
  }

  // ─── Snapshot ─────────────────────────────────────────────────────────────

  getSnapshot(): {
    added: Record<string, number>;
    completed: Record<string, number>;
    failed: Record<string, number>;
    retried: Record<string, number>;
    workerErrors: Record<string, number>;
    avgDurationMs: Record<string, number>;
  } {
    const avgDurationMs: Record<string, number> = {};
    for (const [k, total] of this.inProcess.totalDurMs.entries()) {
      const count = this.inProcess.totalCount.get(k) ?? 1;
      avgDurationMs[k] = Math.round(total / count);
    }
    return {
      added:         Object.fromEntries(this.inProcess.added),
      completed:     Object.fromEntries(this.inProcess.completed),
      failed:        Object.fromEntries(this.inProcess.failed),
      retried:       Object.fromEntries(this.inProcess.retried),
      workerErrors:  Object.fromEntries(this.inProcess.workerErrors),
      avgDurationMs,
    };
  }

  // ─── Hooks factory ────────────────────────────────────────────────────────

  createHooks(): QueueHooks {
    const self = this;
    return {
      onJobAdded(job: ProcessingJob) {
        self.recordAdded(job.queueName, job.jobName);
      },
      onJobStarted(job: ProcessingJob) {
        self.recordStarted(job.jobId);
      },
      onJobCompleted(job: ProcessingJob, _result: JobResult) {
        self.recordCompleted(job.queueName, job.jobName, job.jobId);
      },
      onJobFailed(job: ProcessingJob) {
        self.recordFailed(job.queueName, job.jobName);
      },
      onJobRetried(job: ProcessingJob) {
        self.recordRetried(job.queueName, job.jobName);
      },
    };
  }

  // ─── Private ─────────────────────────────────────────────────────────────

  private inc(map: Map<string, number>, key: string): void {
    map.set(key, (map.get(key) ?? 0) + 1);
  }

  private initPromClient(): void {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const client = require('prom-client') as {
        Counter: new (o: { name: string; help: string; labelNames: string[] }) => PromCounter;
      };
      const p = (name: string, help: string) =>
        new client.Counter({ name: `${this.prefix}${name}`, help, labelNames: ['queue', 'job'] });

      this.promAdded        = p('queue_jobs_added_total',      'Total jobs added to the queue.');
      this.promCompleted    = p('queue_jobs_completed_total',  'Total jobs completed successfully.');
      this.promFailed       = p('queue_jobs_failed_total',     'Total jobs permanently failed.');
      this.promRetried      = p('queue_jobs_retried_total',    'Total job retry attempts.');
      this.promWorkerErrors = p('queue_worker_errors_total',   'Total worker handler errors.');
    } catch {
      process.stderr.write('[QueueMetrics] prom-client not available — using in-process counters\n');
    }
  }
}
