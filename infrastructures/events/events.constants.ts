import { EventName } from './events.types';

// ─── DI Tokens ────────────────────────────────────────────────────────────────

/**
 * DI token for the EventBusOptions object.
 * Injected into EventsService and EventBusAdapter constructors.
 */
export const EVENTS_MODULE_OPTIONS = Symbol('EVENTS_MODULE_OPTIONS');

/**
 * Metadata key used by @OnEvent() to mark handler methods.
 * Stored as Reflect metadata on the method and read by EventsExplorer.
 */
export const ON_EVENT_METADATA_KEY = 'events:on_event';

/**
 * Metadata key for the optional label attached by @OnEvent().
 */
export const EVENT_HANDLER_LABEL_KEY = 'events:handler_label';

// ─── Defaults ─────────────────────────────────────────────────────────────────

export const DEFAULT_MAX_LISTENERS = 50;
export const DEFAULT_DISPATCH_MODE = 'async' as const;
export const DEFAULT_SAFE_HANDLERS = true;
export const DEFAULT_EVENT_VERSION = 1;

// ─── Event Name Separators ────────────────────────────────────────────────────

/**
 * Convention: event names use dot-notation.
 * e.g.  'posts.created', 'orders.payment.failed', 'auth.session.expired'
 *
 * This is purely a naming convention — the bus treats them as opaque strings.
 */
export const EVENT_NAME_SEPARATOR = '.' as const;

/**
 * Wildcard token — adapters that support wildcards (Redis streams, Kafka topic patterns)
 * use this to match all events in a namespace.
 * e.g.  'posts.*'  would match all posts events.
 *
 * InMemoryEventBusAdapter does NOT support wildcards — future adapters may.
 */
export const EVENT_NAME_WILDCARD = '*' as const;

// ─── Well-Known System Sources ────────────────────────────────────────────────

/**
 * Use these as the `source` field when the event originates from
 * core infrastructure rather than a domain module.
 *
 * Domain modules should define their own source constants locally,
 * e.g.:  export const POSTS_SOURCE = 'posts-module' as const;
 */
export const SYSTEM_SOURCE  = 'system'       as const;
export const UNKNOWN_SOURCE = 'unknown'      as const;
export const REPLAY_SOURCE  = 'event-replay' as const;

// ─── Built-in System Event Names ─────────────────────────────────────────────

/**
 * Infrastructure-level events emitted by the bus itself.
 * Domain modules should NOT emit these names.
 */
export const SYSTEM_EVENTS = {
  /** Fired once when the event bus adapter completes initialisation. */
  BUS_READY:       'system.bus.ready'       as EventName,

  /** Fired during graceful shutdown before handlers are torn down. */
  BUS_SHUTDOWN:    'system.bus.shutdown'    as EventName,

  /** Fired when a handler throws and safeHandlers is true. */
  HANDLER_ERROR:   'system.handler.error'   as EventName,

  /** Fired when publishMany is called (for audit / outbox hooks). */
  BATCH_PUBLISHED: 'system.batch.published' as EventName,
} as const;

export type SystemEventName = (typeof SYSTEM_EVENTS)[keyof typeof SYSTEM_EVENTS];
