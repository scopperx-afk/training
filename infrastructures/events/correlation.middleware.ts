import { Injectable } from '@nestjs/common';
import { IEventMiddleware, PublishedEvent } from './events.types';
import { EventContextService } from './events.context';

export interface CorrelationMiddlewareOptions {
  /**
   * When true, existing fields on the event are NOT overwritten by ALS values.
   * Useful when events are manually constructed with explicit context.
   * @default false (ALS values take precedence)
   */
  preferExistingValues?: boolean;
}

@Injectable()
export class CorrelationMiddleware implements IEventMiddleware {
  private readonly preferExisting: boolean;

  constructor(
    private readonly eventCtx: EventContextService,
    options: CorrelationMiddlewareOptions = {},
  ) {
    this.preferExisting = options.preferExistingValues ?? false;
  }

  before(event: PublishedEvent): boolean {
    const store = this.eventCtx.getStore();
    if (!store) return true; // no context — nothing to inject

    const mutable = event as Mutable<PublishedEvent>;

    if (store.correlationId) {
      if (!this.preferExisting || !event.correlationId) {
        mutable.correlationId = store.correlationId;
      }
    }

    if (store.requestId) {
      if (!this.preferExisting || !event.requestId) {
        mutable.requestId = store.requestId;
      }
    }

    if (store.actorId) {
      if (!this.preferExisting || !event.actorId) {
        mutable.actorId = store.actorId;
      }
    }

    // Inject traceId into event metadata (not a first-class field on the envelope)
    if (store.traceId) {
      const current = (event.metadata ?? {}) as Record<string, unknown>;
      if (!this.preferExisting || !current['traceId']) {
        mutable.metadata = { ...current, traceId: store.traceId };
      }
    }

    return true; // never veto
  }
}

// ─── Mutable helper type ──────────────────────────────────────────────────────

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
