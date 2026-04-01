import { Injectable } from '@nestjs/common';
import { AsyncLocalStorage } from 'async_hooks';
import { QueueName, JobName } from './queue.types';

// ─── Store shape ──────────────────────────────────────────────────────────────

export interface JobAsyncStore {
  /**
   * Logical operation ID propagated from the originating HTTP request or event.
   * Workers inject this into every log entry and child event they publish.
   */
  correlationId?: string;

  /**
   * HTTP requestId from the request that enqueued this job.
   * Available inside the worker so logs can be correlated end-to-end.
   */
  requestId?: string;

  /**
   * The actor (userId, systemId) that triggered the enqueue.
   */
  actorId?: string;

  /**
   * OpenTelemetry trace ID — injected by tracing middleware when OTel is present.
   */
  traceId?: string;

  /**
   * The queue and job being processed — injected automatically by QueueService
   * before invoking the worker handler.
   */
  queueName?: QueueName;
  jobName?:   JobName;
  jobId?:     string;
}

// ─── Service ──────────────────────────────────────────────────────────────────

@Injectable()
export class QueueContextService {
  private readonly storage = new AsyncLocalStorage<JobAsyncStore>();

  // ─── Store lifecycle ──────────────────────────────────────────────────────

  /**
   * Opens a new async context for the duration of `callback`.
   * Called by QueueService before invoking each worker handler.
   */
  run<T>(store: JobAsyncStore, callback: () => T): T {
    return this.storage.run(store, callback);
  }

  /**
   * Shallow-merges `patch` into the current store.
   * No-op outside a run() scope.
   */
  patch(patch: Partial<JobAsyncStore>): void {
    const store = this.storage.getStore();
    if (store) Object.assign(store, patch);
  }

  // ─── Accessors ────────────────────────────────────────────────────────────

  getStore():         JobAsyncStore | undefined { return this.storage.getStore(); }
  getCorrelationId(): string | undefined         { return this.storage.getStore()?.correlationId; }
  getRequestId():     string | undefined         { return this.storage.getStore()?.requestId; }
  getActorId():       string | undefined         { return this.storage.getStore()?.actorId; }
  getTraceId():       string | undefined         { return this.storage.getStore()?.traceId; }
  getJobId():         string | undefined         { return this.storage.getStore()?.jobId; }
  getQueueName():     QueueName | undefined      { return this.storage.getStore()?.queueName; }
  getJobName():       JobName | undefined        { return this.storage.getStore()?.jobName; }
}
