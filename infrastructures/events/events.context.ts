import { Injectable } from '@nestjs/common';
import { AsyncLocalStorage } from 'async_hooks';

// ─── Store shape ──────────────────────────────────────────────────────────────

export interface EventAsyncStore {
  /**
   * Ties events to a logical business operation spanning multiple services.
   * Propagate from HTTP headers (X-Correlation-ID) or generate once per saga.
   */
  correlationId?: string;

  /**
   * The HTTP requestId that triggered the action chain producing these events.
   * Populated automatically when used alongside LoggerContextService.
   */
  requestId?: string;

  /**
   * The authenticated actor (userId, systemId) responsible for the operation.
   * Set once at the start of a request/command handler; auto-injected into events.
   */
  actorId?: string;

  /**
   * OpenTelemetry trace ID for cross-service correlation.
   * Injected by tracing middleware when @opentelemetry/api is present.
   */
  traceId?: string;
}

@Injectable()
export class EventContextService {
  private readonly storage = new AsyncLocalStorage<EventAsyncStore>();

  // ─── Store lifecycle ──────────────────────────────────────────────────────

  /**
   * Runs `callback` inside a new async context with the given store.
   * All async operations inside callback inherit this store automatically.
   */
  run<T>(store: EventAsyncStore, callback: () => T): T {
    return this.storage.run(store, callback);
  }

  /**
   * Runs `callback` with a store derived from the current store.
   * Merges `patch` on top — useful for saga sub-steps that add context.
   */
  runWithPatch<T>(patch: Partial<EventAsyncStore>, callback: () => T): T {
    const current = this.storage.getStore() ?? {};
    return this.storage.run({ ...current, ...patch }, callback);
  }

  // ─── Accessors ────────────────────────────────────────────────────────────

  getStore(): EventAsyncStore | undefined {
    return this.storage.getStore();
  }

  getCorrelationId(): string | undefined {
    return this.storage.getStore()?.correlationId;
  }

  getRequestId(): string | undefined {
    return this.storage.getStore()?.requestId;
  }

  getActorId(): string | undefined {
    return this.storage.getStore()?.actorId;
  }

  getTraceId(): string | undefined {
    return this.storage.getStore()?.traceId;
  }

  /**
   * Shallow-merges `patch` into the current store.
   * No-op when called outside a run() scope.
   */
  patch(patch: Partial<EventAsyncStore>): void {
    const store = this.storage.getStore();
    if (store) Object.assign(store, patch);
  }
}
