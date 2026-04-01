// ─── Module ───────────────────────────────────────────────────────────────────
export { EventsModule }                  from './events.module';
export type { EventsModuleAsyncOptions } from './events.module';

// ─── Services ────────────────────────────────────────────────────────────────
export { EventsService }       from './events.service';
export { EventContextService } from './events.context';
export type { EventAsyncStore } from './events.context';

// ─── Adapters ────────────────────────────────────────────────────────────────
export { EventBusAdapter }           from './event-bus.adapter';
export { InMemoryEventBusAdapter }   from './in-memory-event-bus.adapter';
export { RedisEventBusAdapter }      from './redis-event-bus.adapter';
/**
 * @deprecated Import EVENTS_REDIS_CLIENT from '@your-app/redis' instead.
 * Re-exported here for backward compatibility only.
 */
export { REDIS_CLIENT }              from './redis-event-bus.adapter';
export {
  OutboxEventBusAdapter,
  LogAndStoreDLQHandler,
} from './outbox-event-bus.adapter';
export type {
  IOutboxRepository,
  OutboxRow,
  IDLQHandler,
  OutboxAdapterOptions,
} from './outbox-event-bus.adapter';

// ─── Base event ───────────────────────────────────────────────────────────────
export { BaseEvent, createEvent } from './base-event';

// ─── Decorators ───────────────────────────────────────────────────────────────
export {
  OnEvent,
  EventSource,
  getEventSource,
  RequiresEventVersion,
  ON_EVENT_METADATA_KEY,
} from './events.decorator';
export type { OnEventOptions, OnEventMetadata } from './events.decorator';

// ─── Explorer ─────────────────────────────────────────────────────────────────
export { EventsExplorer } from './events.explorer';

// ─── Middleware ───────────────────────────────────────────────────────────────
export { AuditLogMiddleware }       from './audit-log.middleware';
export type {
  AuditEntry,
  AuditLogMiddlewareOptions,
  IAuditLogger,
} from './audit-log.middleware';

export { TracingMiddleware }        from './tracing.middleware';
export type { TracingMiddlewareOptions } from './tracing.middleware';

export { CircuitBreakerMiddleware } from './circuit-breaker.middleware';
export type {
  CircuitBreakerOptions,
  CircuitState,
} from './circuit-breaker.middleware';

export { CorrelationMiddleware }    from './correlation.middleware';
export type { CorrelationMiddlewareOptions } from './correlation.middleware';

// ─── Deduplication ───────────────────────────────────────────────────────────
export {
  DeduplicationMiddleware,
  InProcessDeduplicationStore,
  RedisDeduplicationStore,
} from './events.dedup';
export type {
  IDeduplicationStore,
  DeduplicationMiddlewareOptions,
  LruStoreOptions,
} from './events.dedup';

// ─── Observability ────────────────────────────────────────────────────────────
export { EventsMetrics }           from './events.metrics';
export type { EventsMetricsOptions } from './events.metrics';

export { EventBusHealthIndicator } from './events.health';
export type { EventBusHealthOptions } from './events.health';

export { EventReplayer }           from './events.replay';
export type { ReplayOptions, ReplayResult } from './events.replay';

// ─── Validation ───────────────────────────────────────────────────────────────
export { validateEventBusOptions } from './events.schema';
export type { ValidatedEventBusOptions } from './events.schema';

// ─── Interfaces ───────────────────────────────────────────────────────────────
export type {
  IBaseEvent,
  IEventBusAdapter,
  IBaseEventInit,
  ISubscriberRecord,
  IEventBusHooks,
  IOutboxCapableAdapter,
} from './events.interface';

// ─── Types ────────────────────────────────────────────────────────────────────
export type {
  EventName,
  EventHandler,
  EventSubscription,
  PublishedEvent,
  EventMetadata,
  DispatchMode,
  IEventMiddleware,
  EventHandlerError,
  EventBusOptions,
  HandlerResult,
} from './events.types';

// ─── Middleware order ─────────────────────────────────────────────────────────
export {
  validateMiddlewareOrder,
  createDefaultMiddlewareStack,
} from './events.middleware-order';
export type { DefaultMiddlewareStackOptions } from './events.middleware-order';

// ─── Constants ────────────────────────────────────────────────────────────────
export {
  EVENTS_MODULE_OPTIONS,
  DEFAULT_MAX_LISTENERS,
  DEFAULT_DISPATCH_MODE,
  DEFAULT_EVENT_VERSION,
  EVENT_NAME_SEPARATOR,
  EVENT_NAME_WILDCARD,
  SYSTEM_EVENTS,
  SYSTEM_SOURCE,
  REPLAY_SOURCE,
} from './events.constants';
export type { SystemEventName } from './events.constants';

// ─── Utilities ────────────────────────────────────────────────────────────────
export {
  createEventName,
  createWildcardPattern,
  extractDomain,
  isBaseEvent,
  validateEventShape,
  normalizeEventMetadata,
  serializeEvent,
  deserializeEvent,
  generateEventId,
  generateEventTimestamp,
  assertEventVersion,
  safeSerialize,
} from './events.utils';
