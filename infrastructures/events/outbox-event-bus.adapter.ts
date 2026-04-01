import { Injectable, Inject, Optional } from '@nestjs/common';
import { EventBusAdapter }     from './event-bus.adapter';
import { IBaseEvent, IOutboxCapableAdapter } from './events.interface';
import {
  EventName, EventHandler, EventSubscription,
  EventBusOptions, PublishedEvent,
} from './events.types';
import { EVENTS_MODULE_OPTIONS } from './events.constants';
import { serializeEvent, deserializeEvent } from './events.utils';
import { HandlerResult } from './events.types';

// ─── Outbox repository contract ───────────────────────────────────────────────

export interface IOutboxRepository {
  /**
   * Inserts an event into the outbox within a DB transaction.
   * MUST be called with the same transaction context as the business operation.
   */
  insert(event: IBaseEvent<unknown>, txContext: unknown): Promise<void>;

  /**
   * Returns undelivered events whose next_retry_at <= `before`.
   * Ordering: oldest created_at first (FIFO delivery order).
   */
  findPending(limit: number, before: Date): Promise<OutboxRow[]>;

  markDelivered(eventId: string): Promise<void>;

  recordFailure(eventId: string, nextRetryAt: Date): Promise<void>;

  moveToDlq(eventId: string, lastError: string): Promise<void>;
}

export interface OutboxRow {
  eventId:  string;
  payload:  string;
  attempts: number;
}

// ─── DLQ strategy ────────────────────────────────────────────────────────────

export interface IDLQHandler {
  handle(event: IBaseEvent<unknown>, lastError: unknown): Promise<void>;
}

export class LogAndStoreDLQHandler implements IDLQHandler {
  constructor(private readonly repo: IOutboxRepository) {}

  async handle(event: IBaseEvent<unknown>, lastError: unknown): Promise<void> {
    const msg = lastError instanceof Error ? lastError.message : String(lastError);
    process.stderr.write(
      `[OutboxAdapter] DLQ: event ${event.eventId} (${event.eventName}) ` +
      `exhausted retries. Last error: ${msg}\n`,
    );
    await this.repo.moveToDlq(event.eventId, msg);
  }
}

// ─── E-M3: Relay publisher interface ─────────────────────────────────────────

/**
 * IEventRelay
 *
 * Minimal interface for relaying an outbox event through the full
 * EventsService middleware pipeline. Implemented by EventsService.
 *
 * OutboxEventBusAdapter accepts a relay publisher via setRelayPublisher().
 * EventsService calls setRelayPublisher() in onApplicationBootstrap() when
 * it detects an outbox-capable adapter — avoiding circular DI dependency.
 *
 * Usage in EventsService.onApplicationBootstrap():
 *
 *   if (this.isOutboxCapable(this.adapter)) {
 *     (this.adapter as OutboxEventBusAdapter).setRelayPublisher(
 *       (event) => this.publishAsync(event)
 *     );
 *   }
 */
export type RelayPublisherFn = (event: IBaseEvent<unknown>) => Promise<HandlerResult[]>;

// ─── Options ──────────────────────────────────────────────────────────────────

export interface OutboxAdapterOptions {
  batchSize?:      number;  // default: 100
  pollIntervalMs?: number;  // default: 1_000
  maxAttempts?:    number;  // default: 5
  backoffBaseMs?:  number;  // default: 1_000
  maxBackoffMs?:   number;  // default: 300_000
  dlqHandler?:     IDLQHandler;
}

// ─── Adapter ──────────────────────────────────────────────────────────────────

@Injectable()
export class OutboxEventBusAdapter
  extends EventBusAdapter
  implements IOutboxCapableAdapter
{
  private readonly innerAdapter:   EventBusAdapter;
  private readonly repository:     IOutboxRepository;
  private readonly batchSize:      number;
  private readonly pollIntervalMs: number;
  private readonly maxAttempts:    number;
  private readonly backoffBaseMs:  number;
  private readonly maxBackoffMs:   number;
  private readonly dlqHandler?:    IDLQHandler;

  /**
   * E-M3 FIX: Relay publisher set after construction via setRelayPublisher().
   * When set, relayRow() dispatches through EventsService.publishAsync()
   * instead of innerAdapter.publishAsync() — full middleware pipeline applies.
   * When null, falls back to innerAdapter.publishAsync() for standalone use.
   */
  private relayPublisher: RelayPublisherFn | null = null;

  private relayTimer:   NodeJS.Timeout | null = null;
  private relayRunning  = false;

  constructor(
    innerAdapter: EventBusAdapter,
    repository:   IOutboxRepository,

    @Optional()
    @Inject(EVENTS_MODULE_OPTIONS)
    options: EventBusOptions & OutboxAdapterOptions = {},
  ) {
    super();
    this.innerAdapter   = innerAdapter;
    this.repository     = repository;
    this.batchSize      = (options as OutboxAdapterOptions).batchSize      ?? 100;
    this.pollIntervalMs = (options as OutboxAdapterOptions).pollIntervalMs ?? 1_000;
    this.maxAttempts    = (options as OutboxAdapterOptions).maxAttempts    ?? 5;
    this.backoffBaseMs  = (options as OutboxAdapterOptions).backoffBaseMs  ?? 1_000;
    this.maxBackoffMs   = (options as OutboxAdapterOptions).maxBackoffMs   ?? 300_000;
    this.dlqHandler     = (options as OutboxAdapterOptions).dlqHandler;
  }

  // ─── E-M3: Relay publisher wiring ────────────────────────────────────────

  /**
   * setRelayPublisher(fn)
   *
   * Called by EventsService.onApplicationBootstrap() when it detects that
   * the active EventBusAdapter is an OutboxEventBusAdapter.
   *
   * After this call, all outbox relay dispatches flow through the full
   * EventsService middleware pipeline (correlation, audit, circuit breaker,
   * onHandlerError, onPublish hooks, ALS context enrichment).
   *
   * Example wire-up in EventsService.onApplicationBootstrap():
   *
   *   if (this.isOutboxCapable(this.adapter)) {
   *     (this.adapter as OutboxEventBusAdapter).setRelayPublisher(
   *       (event) => this.publishAsync(event)
   *     );
   *   }
   */
  setRelayPublisher(fn: RelayPublisherFn): void {
    this.relayPublisher = fn;
  }

  // ─── IEventBusAdapter (delegates to inner) ───────────────────────────────

  async publish<P>(event: IBaseEvent<P>): Promise<void> {
    await this.innerAdapter.publish(event);
  }

  async publishMany<P>(events: IBaseEvent<P>[]): Promise<void> {
    await this.innerAdapter.publishMany(events);
  }

  async publishAsync<P>(event: IBaseEvent<P>): Promise<HandlerResult[]> {
    return this.innerAdapter.publishAsync(event);
  }

  subscribe<P>(eventName: EventName, handler: EventHandler<P>): EventSubscription {
    return this.innerAdapter.subscribe(eventName, handler);
  }

  unsubscribe<P>(eventName: EventName, handler: EventHandler<P>): void {
    this.innerAdapter.unsubscribe(eventName, handler);
  }

  once<P>(eventName: EventName, handler: EventHandler<P>): EventSubscription {
    return this.innerAdapter.once(eventName, handler);
  }

  removeAllListeners(eventName?: EventName): void {
    this.innerAdapter.removeAllListeners(eventName);
  }

  listenerCount(eventName: EventName): number {
    return this.innerAdapter.listenerCount(eventName);
  }

  // ─── IOutboxCapableAdapter ────────────────────────────────────────────────

  async storeInOutbox<P>(event: PublishedEvent<P>, txContext: unknown): Promise<void> {
    await this.repository.insert(event as unknown as IBaseEvent<unknown>, txContext);
  }

  async relayOutboxEvents(): Promise<void> {
    if (this.relayRunning) return;
    this.relayRunning = true;

    try {
      const now     = new Date();
      const pending = await this.repository.findPending(this.batchSize, now);
      for (const row of pending) {
        await this.relayRow(row);
      }
    } finally {
      this.relayRunning = false;
    }
  }

  // ─── Lifecycle ────────────────────────────────────────────────────────────

  onInit(): void {
    this.startRelayLoop();
    this.innerAdapter.onInit?.();
  }

  async onDestroy(): Promise<void> {
    this.stopRelayLoop();
    await this.relayOutboxEvents().catch(() => {});
    await this.innerAdapter.onDestroy?.();
  }

  // ─── Relay logic ─────────────────────────────────────────────────────────

  private async relayRow(row: OutboxRow): Promise<void> {
    let event: IBaseEvent<unknown>;
    try {
      event = deserializeEvent(row.payload);
    } catch (err) {
      await this.handleDlq(
        { eventId: row.eventId, eventName: 'unknown' as EventName,
          source: 'outbox', version: 0, occurredAt: '', payload: null },
        err,
      );
      return;
    }

    try {
      /**
       * E-M3 FIX: Dispatch through the full EventsService pipeline when available.
       *
       * Before fix: this.innerAdapter.publishAsync(event)
       *   - Bypassed all middleware (correlation, audit, circuit breaker)
       *   - onHandlerError never fired
       *   - Replayed events were invisible to ALS context and onPublish hooks
       *
       * After fix: this.relayPublisher(event) — set to EventsService.publishAsync
       *   - Full middleware pipeline runs on every relayed event
       *   - Audit log receives relayed events with proper correlation IDs
       *   - Circuit breaker applies to relayed events
       *   - onHandlerError fires when relay handlers fail
       *
       * Fallback: if relayPublisher not yet set (standalone use, or before
       * onApplicationBootstrap() has run), use innerAdapter directly.
       */
      const results = this.relayPublisher
        ? await this.relayPublisher(event)
        : await this.innerAdapter.publishAsync(event);

      const errors = results
        .filter((r): r is Extract<typeof r, { status: 'rejected' }> => r.status === 'rejected')
        .map((r) => r.reason);

      if (errors.length > 0) {
        throw errors[0];
      }

      await this.repository.markDelivered(event.eventId);
    } catch (err) {
      const nextAttempt = row.attempts + 1;

      if (nextAttempt >= this.maxAttempts) {
        await this.handleDlq(event, err);
      } else {
        const backoffMs  = Math.min(this.backoffBaseMs * 2 ** nextAttempt, this.maxBackoffMs);
        const nextRetry  = new Date(Date.now() + backoffMs);
        await this.repository.recordFailure(event.eventId, nextRetry);

        process.stderr.write(
          `[OutboxAdapter] Relay failed for ${event.eventId} (attempt ${nextAttempt}/${this.maxAttempts}). ` +
          `Retrying in ${Math.round(backoffMs / 1000)}s. Error: ${String(err)}\n`,
        );
      }
    }
  }

  private async handleDlq(event: IBaseEvent<unknown>, error: unknown): Promise<void> {
    if (this.dlqHandler) {
      try {
        await this.dlqHandler.handle(event, error);
      } catch (dlqErr) {
        process.stderr.write(`[OutboxAdapter] DLQ handler failed: ${String(dlqErr)}\n`);
      }
    } else {
      const msg = error instanceof Error ? error.message : String(error);
      process.stderr.write(
        `[OutboxAdapter] DLQ: ${event.eventId} (${event.eventName}) ` +
        `exhausted ${this.maxAttempts} attempts. Error: ${msg}\n`,
      );
      await this.repository.moveToDlq(event.eventId, msg).catch(() => {});
    }
  }

  private startRelayLoop(): void {
    this.relayTimer = setInterval(() => {
      void this.relayOutboxEvents();
    }, this.pollIntervalMs);
    this.relayTimer.unref?.();
  }

  private stopRelayLoop(): void {
    if (this.relayTimer) {
      clearInterval(this.relayTimer);
      this.relayTimer = null;
    }
  }

  static serialize<P>(event: IBaseEvent<P>): string {
    return serializeEvent(event);
  }

  static deserialize<P = unknown>(json: string): IBaseEvent<P> {
    return deserializeEvent<P>(json);
  }

  static nextRetryAt(attempt: number, baseMs = 1_000, maxMs = 300_000): Date {
    const delay = Math.min(baseMs * 2 ** attempt, maxMs);
    return new Date(Date.now() + delay);
  }
}
