import { IEventMiddleware, PublishedEvent, HandlerResult } from './events.types';

// ─── OTel lazy loader ─────────────────────────────────────────────────────────

type OtelApi = typeof import('@opentelemetry/api');
type OtelSpan = import('@opentelemetry/api').Span;

let _otel: OtelApi | null | undefined = undefined;

function tryLoadOtel(): OtelApi | null {
  if (_otel !== undefined) return _otel;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    _otel = require('@opentelemetry/api') as OtelApi;
  } catch {
    _otel = null;
  }
  return _otel;
}

// ─── Active span record ───────────────────────────────────────────────────────


interface ActiveSpanRecord {
  span:      OtelSpan;
  createdAt: number;  // Date.now() at before() call time
}

// ─── Cleanup constants ────────────────────────────────────────────────────────


const SPAN_MAX_AGE_MS = 30_000;

const SPAN_CLEANUP_INTERVAL_MS = 60_000;

// ─── Options ──────────────────────────────────────────────────────────────────

export interface TracingMiddlewareOptions {

  serviceName?: string;
  recordPayload?: boolean;
  spanMaxAgeMs?: number;
  cleanupIntervalMs?: number;
}

// ─── Middleware ───────────────────────────────────────────────────────────────

export class TracingMiddleware implements IEventMiddleware {
  private readonly serviceName?:    string;
  private readonly recordPayload:   boolean;
  private readonly spanMaxAgeMs:    number;
  private readonly activeSpans = new Map<string, ActiveSpanRecord>();
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: TracingMiddlewareOptions = {}) {
    this.serviceName   = options.serviceName;
    this.recordPayload = options.recordPayload ?? false;
    this.spanMaxAgeMs  = options.spanMaxAgeMs  ?? SPAN_MAX_AGE_MS;

    const intervalMs = options.cleanupIntervalMs ?? SPAN_CLEANUP_INTERVAL_MS;
    if (intervalMs > 0) {
      this.cleanupTimer = setInterval(() => this.sweepOrphanedSpans(), intervalMs);
      if (this.cleanupTimer.unref) {
        this.cleanupTimer.unref();
      }
    }
  }

  before(event: PublishedEvent): boolean {
    const otel = tryLoadOtel();
    if (!otel) return true;

    const tracer = otel.trace.getTracer(
      this.serviceName ?? event.source,
      String(event.version),
    );

    const span = tracer.startSpan(`event.publish: ${event.eventName}`, {
      attributes: {
        'messaging.system':      'in-memory-event-bus',
        'messaging.destination': event.eventName,
        'messaging.message_id':  event.eventId,
        'event.source':          event.source,
        'event.version':         event.version,
        ...(event.correlationId ? { 'correlation.id': event.correlationId } : {}),
        ...(event.requestId     ? { 'request.id':     event.requestId }     : {}),
        ...(event.actorId       ? { 'actor.id':        event.actorId }      : {}),
        ...(this.recordPayload  ? { 'event.payload':   JSON.stringify(event.payload) } : {}),
      },
    });

    this.activeSpans.set(event.eventId, {
      span,
      createdAt: Date.now(),
    });

    return true;
  }

  after(
    event:          PublishedEvent,
    handlerResults: HandlerResult[],
  ): void {
    const record = this.activeSpans.get(event.eventId);
    if (!record) return;

    this.activeSpans.delete(event.eventId);
    this.endSpan(record.span, handlerResults);
  }

  private sweepOrphanedSpans(): void {
    const now = Date.now();

    for (const [eventId, record] of this.activeSpans.entries()) {
      const ageMs = now - record.createdAt;
      if (ageMs < this.spanMaxAgeMs) continue;

      this.activeSpans.delete(eventId);

      const otel = tryLoadOtel();
      if (otel) {
        record.span.setStatus({
          code:    otel.SpanStatusCode.ERROR,
          message: `Span orphaned — after() was never called (age: ${ageMs}ms)`,
        });
        record.span.setAttribute('event.orphaned', true);
        record.span.setAttribute('event.orphan_age_ms', ageMs);
      }

      record.span.end();
    }
  }

  private endSpan(span: OtelSpan, handlerResults: HandlerResult[]): void {
    const otel = tryLoadOtel();
    if (!otel) return;

    const rejected = handlerResults.filter((r) => r.status === 'rejected');

    if (rejected.length > 0) {
      span.setStatus({
        code:    otel.SpanStatusCode.ERROR,
        message: `${rejected.length}/${handlerResults.length} handlers failed`,
      });
      span.setAttribute('event.handler_errors', rejected.length);
    } else {
      span.setStatus({ code: otel.SpanStatusCode.OK });
    }

    span.setAttribute('event.handler_count', handlerResults.length);
    span.end();
  }

  destroy(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    // Force-end any remaining orphans immediately
    this.sweepOrphanedSpans();
    this.activeSpans.clear();
  }

  activeSpanCount(): number {
    return this.activeSpans.size;
  }
}
