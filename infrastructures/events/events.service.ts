import {
  Injectable, Inject, Optional,
  OnApplicationBootstrap, OnApplicationShutdown,
} from '@nestjs/common';
import { EventBusAdapter }        from './event-bus.adapter';
import { IBaseEvent, ISubscriberRecord, IOutboxCapableAdapter } from './events.interface';
import {
  EventName, EventHandler, EventSubscription,
  EventBusOptions, HandlerResult,
} from './events.types';
import { EVENTS_MODULE_OPTIONS }       from './events.constants';
import { generateHandlerId, isoNow, toPublishedEvent, serializeEvent } from './events.utils';
import { validateEventBusOptions }     from './events.schema';
import { validateMiddlewareOrder }     from './events.middleware-order';
import { EventContextService }         from './events.context';
import { OutboxEventBusAdapter }       from './outbox-event-bus.adapter';

@Injectable()
export class EventsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly options:    EventBusOptions;
  private readonly middleware: NonNullable<EventBusOptions['middleware']>;

  private readonly subscriberRegistry = new Map<string, ISubscriberRecord>();

  constructor(
    private readonly adapter: EventBusAdapter,

    @Optional()
    @Inject(EVENTS_MODULE_OPTIONS)
    rawOptions: EventBusOptions = {},

    @Optional()
    private readonly eventCtx?: EventContextService,
  ) {
    this.options    = validateEventBusOptions(rawOptions) as EventBusOptions;
    this.middleware = validateMiddlewareOrder(this.options.middleware ?? []);
  }

  // ─── Lifecycle ────────────────────────────────────────────────────────────

  async onApplicationBootstrap(): Promise<void> {
    await this.adapter.onInit?.();

    if (this.isOutboxCapable(this.adapter)) {
      (this.adapter as unknown as OutboxEventBusAdapter).setRelayPublisher(
        (event) => this.publishAsync(event),
      );
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.adapter.onDestroy?.();
    this.subscriberRegistry.clear();
  }

  async publish<P>(event: IBaseEvent<P>, txContext?: unknown): Promise<void> {
    const enriched  = this.enrichFromContext(event);
    const published = toPublishedEvent(enriched);

    const proceed = await this.runBeforeMiddleware(published);
    if (!proceed) return;

    // ── Outbox path ────────────────────────────────────────────────────────
    if (txContext !== undefined && this.isOutboxCapable(this.adapter)) {
      await this.adapter.storeInOutbox(published, txContext);
      // H2 FIX: call publishAsync to get real results so middleware after()
      // (audit log, circuit breaker, metrics) receives accurate HandlerResult[].
      const results = await this.adapter.publishAsync(enriched);
      await this.runAfterMiddleware(published, results);
      this.reportRejected(results, enriched);
      try { await this.options.onPublish?.(published); } catch { /* intentional */ }
      return;
    }

    // ── Dispatch (unified: always async under the hood) ────────────────────
    const results = await this.adapter.publishAsync(enriched);

    await this.runAfterMiddleware(published, results);
    this.reportRejected(results, enriched);

    try { await this.options.onPublish?.(published); } catch { /* intentional */ }

    // sync mode: caller expects errors to propagate — rethrow first rejection
    if (this.options.dispatchMode === 'sync' && this.options.safeHandlers === false) {
      const first = results.find((r) => r.status === 'rejected');
      if (first) throw (first as Extract<HandlerResult, { status: 'rejected' }>).reason;
    }
  }

  async publishMany<P>(events: IBaseEvent<P>[]): Promise<void> {
    for (const event of events) {
      await this.publish(event).catch((err: unknown) => {
        this.options.onHandlerError?.({
          handlerId:  'publish-many-dispatch',
          eventName:  event.eventName,
          eventId:    event.eventId,
          error:      err,
          occurredAt: isoNow(),
        });
      });
    }
  }

  async publishAsync<P>(event: IBaseEvent<P>): Promise<HandlerResult[]> {
    const enriched  = this.enrichFromContext(event);
    const published = toPublishedEvent(enriched);

    const proceed = await this.runBeforeMiddleware(published);
    if (!proceed) return [];

    const results = await this.adapter.publishAsync(enriched);

    await this.runAfterMiddleware(published, results);
    this.reportRejected(results, enriched);

    try { await this.options.onPublish?.(published); } catch { /* intentional */ }

    return results;
  }

  // ─── Subscribing ──────────────────────────────────────────────────────────

  subscribe<P>(
    eventName: EventName,
    handler:   EventHandler<P>,
    label?:    string,
  ): EventSubscription {
    const handlerId = generateHandlerId();
    this.subscriberRegistry.set(handlerId, {
      handlerId, eventName, once: false,
      registeredAt: isoNow(), label,
    });

    const subscription = this.adapter.subscribe(eventName, handler);

    return {
      ...subscription,
      handlerId,
      unsubscribe: () => {
        subscription.unsubscribe();
        this.subscriberRegistry.delete(handlerId);
      },
    };
  }

  unsubscribe<P>(eventName: EventName, handler: EventHandler<P>): void {
    this.adapter.unsubscribe(eventName, handler);
  }

  once<P>(
    eventName: EventName,
    handler:   EventHandler<P>,
    label?:    string,
  ): EventSubscription {
    const handlerId = generateHandlerId();
    this.subscriberRegistry.set(handlerId, {
      handlerId, eventName, once: true,
      registeredAt: isoNow(), label,
    });

    // Removes the registry entry when the handler fires naturally
    const selfCleaningHandler: EventHandler<P> = (event) => {
      this.subscriberRegistry.delete(handlerId);
      return handler(event);
    };

    const subscription = this.adapter.once(eventName, selfCleaningHandler);

    return {
      ...subscription,
      handlerId,
      unsubscribe: () => {
        subscription.unsubscribe();
        this.subscriberRegistry.delete(handlerId);
      },
    };
  }

  waitFor<P>(
    eventName: EventName,
    opts: { timeoutMs?: number } = {},
  ): Promise<IBaseEvent<P>> {
    return new Promise((resolve, reject) => {
      const timeoutMs = opts.timeoutMs ?? 30_000;

      const timer = setTimeout(() => {
        subscription.unsubscribe();
        reject(new Error(
          `[EventsService] Timeout waiting for "${eventName}" after ${timeoutMs}ms`,
        ));
      }, timeoutMs);

      const subscription = this.once<P>(eventName, (event) => {
        clearTimeout(timer);
        resolve(event as unknown as IBaseEvent<P>);
      });
    });
  }

  // ─── Cleanup ──────────────────────────────────────────────────────────────

  removeAllListeners(eventName?: EventName): void {
    this.adapter.removeAllListeners(eventName);
    if (eventName) {
      for (const [id, record] of this.subscriberRegistry.entries()) {
        if (record.eventName === eventName) this.subscriberRegistry.delete(id);
      }
    } else {
      this.subscriberRegistry.clear();
    }
  }

  // ─── Diagnostics ──────────────────────────────────────────────────────────

  listSubscriptions(): ISubscriberRecord[] {
    return [...this.subscriberRegistry.values()];
  }

  listenerCount(eventName: EventName): number {
    return this.adapter.listenerCount(eventName);
  }

  serialize<P>(event: IBaseEvent<P>): string {
    return serializeEvent(event);
  }

  // ─── Context enrichment ───────────────────────────────────────────────────

  private enrichFromContext<P>(event: IBaseEvent<P>): IBaseEvent<P> {
    if (!this.eventCtx) return event;
    const store = this.eventCtx.getStore();
    if (!store) return event;

    const correlationId = event.correlationId ?? store.correlationId;
    const requestId     = event.requestId     ?? store.requestId;
    const actorId       = event.actorId       ?? store.actorId;

    if (
      correlationId === event.correlationId &&
      requestId     === event.requestId     &&
      actorId       === event.actorId
    ) {
      return event; // no change — same reference, no allocation
    }

    return { ...event, correlationId, requestId, actorId };
  }

  // ─── Middleware ───────────────────────────────────────────────────────────

  private async runBeforeMiddleware(
    event: ReturnType<typeof toPublishedEvent>,
  ): Promise<boolean> {
    for (const mw of this.middleware) {
      if (mw.before) {
        const proceed = await mw.before(event);
        if (proceed === false) return false;
      }
    }
    return true;
  }

  private async runAfterMiddleware(
    event:   ReturnType<typeof toPublishedEvent>,
    results: HandlerResult[],
  ): Promise<void> {
    for (const mw of this.middleware) {
      try { await mw.after?.(event, results); } catch { /* must not crash */ }
    }
  }

  // ─── Error reporting ──────────────────────────────────────────────────────

  private reportRejected<P>(
    results: HandlerResult[],
    event:   IBaseEvent<P>,
  ): void {
    if (!this.options.onHandlerError) return;

    for (const result of results) {
      if (result.status === 'rejected') {
        this.options.onHandlerError({
          handlerId:  result.handlerId,
          eventName:  event.eventName,
          eventId:    event.eventId,
          error:      result.reason,
          occurredAt: isoNow(),
        });
      }
    }
  }

  // ─── Type narrowing ───────────────────────────────────────────────────────

  private isOutboxCapable(
    adapter: EventBusAdapter,
  ): adapter is EventBusAdapter & IOutboxCapableAdapter {
    return typeof (adapter as unknown as IOutboxCapableAdapter).storeInOutbox === 'function';
  }
}
