import { Injectable } from '@nestjs/common';
import { IEventMiddleware, PublishedEvent, EventName } from './events.types';

// ─── Prom-client types (soft dependency) ─────────────────────────────────────

type PromCounter = { inc(labels?: Record<string, string>): void };

// ─── Options ──────────────────────────────────────────────────────────────────

export interface EventsMetricsOptions {
  usePromClient?: boolean;
  prefix?:        string;
}

// ─── Metrics service ──────────────────────────────────────────────────────────

@Injectable()
export class EventsMetrics {
  private readonly prefix: string;

  /** In-process fallback counters */
  private readonly inProcess = {
    published:     new Map<string, number>(),
    handlerErrors: new Map<string, number>(),
    circuitOpen:   new Map<string, number>(),
    dedupRejected: new Map<string, number>(),
    totalDurationMs: new Map<string, number>(),
    totalCount:    new Map<string, number>(),
  };

  private promPublished?:     PromCounter;
  private promHandlerErrors?: PromCounter;
  private promCircuitOpen?:   PromCounter;
  private promDedupRejected?: PromCounter;

  constructor(options: EventsMetricsOptions = {}) {
    this.prefix = options.prefix ?? '';
    if (options.usePromClient) this.initPromClient();
  }

  // ─── Recording ─────────────────────────────────────────────────────────────

  recordPublished(eventName: EventName, source: string): void {
    if (this.promPublished) {
      this.promPublished.inc({ event_name: eventName, source });
    } else {
      this.inc(this.inProcess.published, eventName);
    }
  }

  recordHandlerError(eventName: EventName): void {
    if (this.promHandlerErrors) {
      this.promHandlerErrors.inc({ event_name: eventName });
    } else {
      this.inc(this.inProcess.handlerErrors, eventName);
    }
  }

  recordCircuitOpen(eventName: EventName): void {
    if (this.promCircuitOpen) {
      this.promCircuitOpen.inc({ event_name: eventName });
    } else {
      this.inc(this.inProcess.circuitOpen, eventName);
    }
  }

  recordDedupRejected(eventName: EventName): void {
    if (this.promDedupRejected) {
      this.promDedupRejected.inc({ event_name: eventName });
    } else {
      this.inc(this.inProcess.dedupRejected, eventName);
    }
  }

  recordDuration(eventName: EventName, durationMs: number): void {
    const prev = this.inProcess.totalDurationMs.get(eventName) ?? 0;
    this.inProcess.totalDurationMs.set(eventName, prev + durationMs);
    this.inc(this.inProcess.totalCount, eventName);
  }

  // ─── Snapshot ─────────────────────────────────────────────────────────────

  getSnapshot(): {
    published:     Record<string, number>;
    handlerErrors: Record<string, number>;
    circuitOpen:   Record<string, number>;
    dedupRejected: Record<string, number>;
    avgDurationMs: Record<string, number>;
  } {
    const avgDurationMs: Record<string, number> = {};
    for (const [name, total] of this.inProcess.totalDurationMs.entries()) {
      const count = this.inProcess.totalCount.get(name) ?? 1;
      avgDurationMs[name] = Math.round(total / count);
    }

    return {
      published:     Object.fromEntries(this.inProcess.published),
      handlerErrors: Object.fromEntries(this.inProcess.handlerErrors),
      circuitOpen:   Object.fromEntries(this.inProcess.circuitOpen),
      dedupRejected: Object.fromEntries(this.inProcess.dedupRejected),
      avgDurationMs,
    };
  }

  // ─── Middleware factory ───────────────────────────────────────────────────

  /**
   * Returns an IEventMiddleware that records publish counts and durations.
   */
  createMiddleware(): IEventMiddleware {
    const startTimes = new Map<string, number>();
    const self = this;

    return {
      before(event: PublishedEvent): boolean {
        startTimes.set(event.eventId, Date.now());
        return true;
      },
      after(event: PublishedEvent): void {
        const start = startTimes.get(event.eventId);
        startTimes.delete(event.eventId);
        self.recordPublished(event.eventName, event.source);
        if (start) self.recordDuration(event.eventName, Date.now() - start);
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

      this.promPublished = new client.Counter({
        name:       `${this.prefix}events_published_total`,
        help:       'Total events published by name and source.',
        labelNames: ['event_name', 'source'],
      });
      this.promHandlerErrors = new client.Counter({
        name:       `${this.prefix}events_handler_errors_total`,
        help:       'Total event handler errors by event name.',
        labelNames: ['event_name'],
      });
      this.promCircuitOpen = new client.Counter({
        name:       `${this.prefix}events_circuit_open_total`,
        help:       'Total circuit-breaker open transitions by event name.',
        labelNames: ['event_name'],
      });
      this.promDedupRejected = new client.Counter({
        name:       `${this.prefix}events_dedup_rejected_total`,
        help:       'Total duplicate events rejected by event name.',
        labelNames: ['event_name'],
      });
    } catch {
      process.stderr.write(
        '[EventsMetrics] prom-client not available — using in-process counters\n',
      );
    }
  }
}
