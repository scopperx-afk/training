
import { IEventMiddleware, PublishedEvent } from './events.types';
import { HandlerResult } from './events.types';

// ─── Audit entry shape ────────────────────────────────────────────────────────

export interface AuditEntry {
  eventId:          string;
  eventName:        string;
  source:           string;
  version:          number;
  occurredAt:       string;
  auditedAt:        string;
  correlationId?:   string;
  requestId?:       string;
  actorId?:         string;

  /** Serialised payload byte length — helps catch unexpectedly large events. */
  payloadSizeBytes: number;

  /** Total wall-clock time from publish() call to all handlers settling (ms). */
  dispatchDurationMs?: number;

  /** Per-handler outcome counts from the after() hook. */
  handlerResults?: {
    total:     number;
    fulfilled: number;
    rejected:  number;
  };
}

// ─── Logger interface (compatible with LoggerService) ─────────────────────────

export interface IAuditLogger {
  audit(message: string, metadata?: Record<string, unknown>): void;
  info(message:  string, metadata?: Record<string, unknown>): void;
}

// ─── Options ──────────────────────────────────────────────────────────────────

export interface AuditLogMiddlewareOptions {
  /** Logger instance (LoggerService, pino, winston, etc.) */
  logger?: IAuditLogger;

  /**
   * Custom async writer for persisting audit entries to a database or
   * external audit service. Errors thrown here are swallowed — audit hooks
   * must never crash the publish pipeline.
   */
  writer?: (entry: AuditEntry) => Promise<void> | void;

  /**
   * Whether to include the event payload in the audit entry.
   * Disable for high-frequency events or events with sensitive data.
   * @default false
   */
  includePayload?: boolean;

  /**
   * Minimum payload size in bytes to log a warning.
   * Helps detect accidentally large events early.
   * @default 50_000 (50 KB)
   */
  warnPayloadBytesThreshold?: number;
}

// ─── Middleware ───────────────────────────────────────────────────────────────

export class AuditLogMiddleware implements IEventMiddleware {
  private readonly logger?:               IAuditLogger;
  private readonly writer?:               (entry: AuditEntry) => Promise<void> | void;
  private readonly includePayload:        boolean;
  private readonly warnThreshold:         number;

  /** Tracks publish start times by eventId for duration measurement. */
  private readonly startTimes = new Map<string, number>();

  constructor(options: AuditLogMiddlewareOptions = {}) {
    this.logger          = options.logger;
    this.writer          = options.writer;
    this.includePayload  = options.includePayload        ?? false;
    this.warnThreshold   = options.warnPayloadBytesThreshold ?? 50_000;
  }

  before(event: PublishedEvent): boolean {
    // Record start time for duration measurement in after()
    this.startTimes.set(event.eventId, Date.now());
    return true; // never veto
  }

  async after(
    event:          PublishedEvent,
    handlerResults: HandlerResult[],
  ): Promise<void> {
    const startTime = this.startTimes.get(event.eventId);
    this.startTimes.delete(event.eventId);

    const payloadSizeBytes = this.measurePayload(event.payload);
    const dispatchDurationMs = startTime ? Date.now() - startTime : undefined;

    const fulfilled = handlerResults.filter((r) => r.status === 'fulfilled').length;
    const rejected  = handlerResults.filter((r) => r.status === 'rejected').length;

    const entry: AuditEntry = {
      eventId:          event.eventId,
      eventName:        event.eventName,
      source:           event.source,
      version:          event.version,
      occurredAt:       event.occurredAt,
      auditedAt:        new Date().toISOString(),
      correlationId:    event.correlationId,
      requestId:        event.requestId,
      actorId:          event.actorId,
      payloadSizeBytes,
      dispatchDurationMs,
      handlerResults: {
        total:     handlerResults.length,
        fulfilled,
        rejected,
      },
      ...(this.includePayload ? { payload: event.payload } : {}),
    };

    // Warn on unexpectedly large payloads
    if (payloadSizeBytes > this.warnThreshold) {
      this.logger?.info('[AuditLog] Large event payload detected', {
        eventName:        event.eventName,
        payloadSizeBytes,
        threshold:        this.warnThreshold,
      });
    }

    // Structured logger output
    this.logger?.audit(`event.published: ${event.eventName}`, entry as unknown as Record<string, unknown>);

    // Custom writer (database, audit service, S3, etc.)
    if (this.writer) {
      try {
        await this.writer(entry);
      } catch (err) {
        // Swallow — audit hooks must never crash the publish pipeline
        process.stderr.write(
          `[AuditLogMiddleware] writer error for ${event.eventId}: ${String(err)}\n`,
        );
      }
    }
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────

  private measurePayload(payload: unknown): number {
    try {
      return Buffer.byteLength(JSON.stringify(payload), 'utf8');
    } catch {
      return 0;
    }
  }
}
