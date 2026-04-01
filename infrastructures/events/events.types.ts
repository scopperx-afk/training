// ─── Event Naming ─────────────────────────────────────────────────────────────

/**
 * Branded string type — forces event names to go through `createEventName()`
 * or an explicit cast, preventing raw arbitrary strings at call sites.
 *
 * Example:  'posts.created'  →  EventName
 */
export type EventName = string & { readonly __brand: 'EventName' };

// ─── Handler Signatures ───────────────────────────────────────────────────────

/**
 * Typed event handler.  P = payload shape of the specific event.
 * Handlers may be sync or async — the bus normalises both.
 */
export type EventHandler<P = unknown> = (
  event: PublishedEvent<P>,
) => void | Promise<void>;

/**
 * The shape received by every handler.
 * Combines the full event envelope with the resolved payload type.
 */
export type PublishedEvent<P = unknown> = Readonly<{
  eventId:       string;
  eventName:     EventName;
  occurredAt:    string;         // ISO-8601
  source:        string;
  version:       number;
  payload:       P;
  correlationId?: string;
  requestId?:    string;
  actorId?:      string;
  metadata?:     EventMetadata;
}>;

// ─── Metadata ─────────────────────────────────────────────────────────────────

/**
 * Open-ended metadata bag.
 * Intentionally wide — callers are responsible for what they put here.
 * Do NOT store sensitive data (tokens, passwords) in metadata.
 */
export type EventMetadata = Record<string, unknown>;

// ─── Subscription Handle ──────────────────────────────────────────────────────

/**
 * Returned by subscribe() and once().
 * Callers use this to unsubscribe without holding a handler reference.
 */
export interface EventSubscription {
  readonly eventName: EventName;
  readonly handlerId: string;
  unsubscribe(): void;
}

// ─── Dispatch Mode ────────────────────────────────────────────────────────────

/**
 * sync  — handlers are called in series; errors propagate to caller.
 * async — handlers are awaited with Promise.allSettled; caller never throws.
 */
export type DispatchMode = 'sync' | 'async';

// ─── Middleware ───────────────────────────────────────────────────────────────

// ─── Handler Result ───────────────────────────────────────────────────────────

/**
 * Result of a single handler invocation.
 * Extends PromiseSettledResult with the handlerId so middleware and hooks
 * can attribute errors to the specific subscriber that failed.
 *
 * handlerId maps to ISubscriberRecord.handlerId in EventsService's registry.
 */
export type HandlerResult =
  | ({ status: 'fulfilled'; value: void   } & { handlerId: string })
  | ({ status: 'rejected';  reason: unknown } & { handlerId: string });

// ─── Middleware ───────────────────────────────────────────────────────────────

/**
 * Middleware is called before and after every publish.
 * Designed for: outbox recording, audit hooks, distributed tracing propagation.
 *
 * `before()` returning false vetoes the publish (useful for circuit-breaking).
 *
 * `after()` now receives HandlerResult[] — each result carries the handlerId
 * of the specific subscriber, enabling accurate error attribution in audit
 * logs, tracing spans, and circuit-breaker state machines.
 */
export interface IEventMiddleware {
  before?(event: PublishedEvent): boolean | Promise<boolean>;
  after?(event: PublishedEvent, handlerResults: HandlerResult[]): void | Promise<void>;
}

// ─── Error Context ────────────────────────────────────────────────────────────

export interface EventHandlerError {
  handlerId:  string;
  eventName:  EventName;
  eventId:    string;
  error:      unknown;
  occurredAt: string;
}

// ─── Module Configuration ─────────────────────────────────────────────────────

/**
 * Options accepted by EventsModule.forRoot() / forRootAsync().
 */
export interface EventBusOptions {
  /**
   * Default dispatch mode for publish().
   * publishAsync() always uses 'async' regardless of this setting.
   * @default 'async'
   */
  dispatchMode?: DispatchMode;

  /**
   * When true, handler errors are caught and forwarded to onHandlerError
   * instead of propagating to the caller.
   * @default true
   */
  safeHandlers?: boolean;

  /**
   * Maximum number of listeners per event name.
   * Matches Node's EventEmitter semantics; raise for fan-out heavy scenarios.
   * @default 50
   */
  maxListeners?: number;

  /**
   * Called when a handler throws and safeHandlers is true.
   * Integrate with your LoggerService or Sentry here.
   */
  onHandlerError?: (ctx: EventHandlerError) => void;

  /**
   * Middleware applied to every publish, in registration order.
   * Add outbox recorder, tracing propagator, etc. here.
   */
  middleware?: IEventMiddleware[];

  /**
   * Called after every successful publish (all middleware and handlers settled).
   * Use for audit logging, distributed tracing spans, analytics, etc.
   * Errors thrown here are swallowed — hooks must never crash the publish pipeline.
   */
  onPublish?: (event: PublishedEvent) => void | Promise<void>;
}
