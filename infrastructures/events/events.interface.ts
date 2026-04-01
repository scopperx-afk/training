import {
  EventName,
  EventHandler,
  EventSubscription,
  PublishedEvent,
  EventMetadata,
  HandlerResult,
} from './events.types';

// ─── Base Event Shape ─────────────────────────────────────────────────────────
export interface IBaseEvent<P = unknown, M extends EventMetadata = EventMetadata> {
  /** Globally unique event identifier (UUID v4). Auto-generated if omitted. */
  readonly eventId: string;

  /** Namespaced event identifier, e.g. 'posts.created', 'orders.payment.failed'. */
  readonly eventName: EventName;

  /** ISO-8601 timestamp of when the event occurred. */
  readonly occurredAt: string;

  /**
   * The system/module that produced this event.
   * Use a stable machine-readable identifier: 'posts-service', 'billing-module'.
   */
  readonly source: string;

  /**
   * Schema version — increment when the payload shape is breaking-changed.
   * Consumers can gate on version to maintain backward compatibility.
   * @default 1
   */
  readonly version: number;

  /** Domain-specific data carried by this event. */
  readonly payload: P;

  /**
   * Ties this event to a logical operation that may span multiple services.
   * Propagate from request headers (e.g., X-Correlation-ID).
   */
  readonly correlationId?: string;

  /**
   * HTTP request ID from the originating request.
   * Populated automatically by EventsService when AsyncLocalStorage is available.
   */
  readonly requestId?: string;

  /**
   * The actor (user ID, system ID) that triggered the action.
   * Optional — not all events are actor-initiated.
   */
  readonly actorId?: string;

  /** Arbitrary non-domain metadata (tracing, routing hints, etc.). */
  readonly metadata?: M;
}

// ─── Event Bus Adapter Contract ───────────────────────────────────────────────

export interface IEventBusAdapter {
  /**
   * Publish a single event.
   * Implementation decides sync vs async based on its own internals.
   */
  publish<P>(event: IBaseEvent<P>): void | Promise<void>;

  /**
   * Publish multiple events atomically (best-effort for in-memory;
   * transactional for outbox-backed adapters).
   */
  publishMany<P>(events: IBaseEvent<P>[]): void | Promise<void>;

  /**
   * Register a persistent handler for an event name.
   * Returns a subscription handle for later cancellation.
   */
  subscribe<P>(eventName: EventName, handler: EventHandler<P>): EventSubscription;

  /**
   * Deregister a specific handler by reference.
   * Use EventSubscription.unsubscribe() for the ergonomic version.
   */
  unsubscribe<P>(eventName: EventName, handler: EventHandler<P>): void;

  /**
   * Register a one-shot handler that auto-removes after first invocation.
   */
  once<P>(eventName: EventName, handler: EventHandler<P>): EventSubscription;

  /**
   * Publish and await ALL handlers before resolving.
   * Always async — use when caller needs to know all side-effects completed.
   *
   * Returns one HandlerResult per handler invocation.
   * Each result carries the handlerId for accurate error attribution in
   * middleware hooks, audit logs, and onHandlerError callbacks.
   */
  publishAsync<P>(event: IBaseEvent<P>): Promise<HandlerResult[]>;

  /**
   * Remove all handlers, optionally scoped to one event name.
   * Useful for testing teardown and graceful shutdown.
   */
  removeAllListeners(eventName?: EventName): void;

  /**
   * Return the number of registered handlers for an event.
   * Used for diagnostics and maxListeners enforcement.
   */
  listenerCount(eventName: EventName): number;

  /**
   * Lifecycle hook — called once by the module at application bootstrap.
   * Adapters that require connection setup (Redis, Kafka) perform it here.
   */
  onInit?(): void | Promise<void>;

  /**
   * Lifecycle hook — called during graceful shutdown.
   * Adapters must flush pending messages and close connections here.
   */
  onDestroy?(): void | Promise<void>;
}

// ─── Event Factory ────────────────────────────────────────────────────────────

/**
 * Describes the constructor options for BaseEvent.
 * Everything except eventId and occurredAt (auto-generated).
 */
export interface IBaseEventInit<P, M extends EventMetadata = EventMetadata> {
  eventName:      EventName;
  source:         string;
  payload:        P;
  version?:       number;
  correlationId?: string;
  requestId?:     string;
  actorId?:       string;
  metadata?:      M;
  /** Override auto-generated ID — useful for replay / idempotency. */
  eventId?:       string;
  /** Override auto-generated timestamp — useful for event sourcing replay. */
  occurredAt?:    string;
}

// ─── Subscriber Registry Entry ────────────────────────────────────────────────

/**
 * Internal tracking record kept by EventsService.
 * Enables diagnostics, leak detection, and graceful cleanup.
 */
export interface ISubscriberRecord {
  handlerId:    string;
  eventName:    EventName;
  once:         boolean;
  registeredAt: string;
  /** Human-readable label injected by @OnEvent decorator or caller. */
  label?:       string;
}

// ─── Outbox-Readiness Contract ────────────────────────────────────────────────

/**
 * Marker interface for adapters that support transactional outbox pattern.
 *
 * When an adapter implements this, EventsService will call
 * `storeInOutbox(event, txContext)` inside the same DB transaction as the
 * business operation, guaranteeing at-least-once delivery.
 *
 * This is an extension point — not required by default.
 */
export interface IOutboxCapableAdapter {
  storeInOutbox<P>(
    event: PublishedEvent<P>,
    transactionContext?: unknown,
  ): Promise<void>;

  relayOutboxEvents(): Promise<void>;
}

// ─── Module-Level Event Hooks ─────────────────────────────────────────────────

/**
 * IEventBusHooks
 *
 * Optional lifecycle hooks for subscribe/unsubscribe events.
 * Extend EventBusOptions with these when you need to react to subscription
 * changes (e.g., metrics, connection management for remote adapters).
 *
 * Note: onPublish lives on EventBusOptions directly, not here, because it is
 * always available regardless of whether a custom hooks object is provided.
 */
export interface IEventBusHooks {
  onHandlerError?(ctx: {
    error:     unknown;
    event:     PublishedEvent;
    handlerId: string;
  }): void | Promise<void>;
  onSubscribe?(record: ISubscriberRecord): void;
  onUnsubscribe?(record: ISubscriberRecord): void;
}
