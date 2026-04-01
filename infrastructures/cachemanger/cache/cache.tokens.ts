/**
 * cache.tokens.ts
 *
 * Single source of truth for ALL NestJS DI injection tokens in the Cache Module.
 *
 * Rule: if it goes inside `{ provide: X }` — it lives here, nowhere else.
 *
 * Why a separate file?
 * ─────────────────────
 * cache.constants.ts mixed DI tokens with numeric defaults, string conventions,
 * and system tags — four unrelated concerns in one file. Consumers who only need
 * to wire a provider had to import from a file full of irrelevant values.
 *
 * Now the import tells you exactly what you're doing:
 *   import { CACHE_MODULE_OPTIONS } from './cache.tokens';   // DI wiring
 *   import { DEFAULT_MAX_KEYS }     from './cache.constants'; // tuning defaults
 *
 * ─── Consumer reference ────────────────────────────────────────────────────────
 *
 *  Token                               | Who injects it
 *  ─────────────────────────────────── | ──────────────────────────────────────────
 *  CACHE_MODULE_OPTIONS                | CacheService, InMemoryCacheAdapter, MultiLayerCacheAdapter
 *  CACHE_LOGGER_TOKEN                  | CacheService, CacheDistributedInvalidationService
 *  CACHE_EVENTS_TOKEN                  | CacheService (future event publishing)
 *  CACHE_L1_ADAPTER                    | MultiLayerCacheAdapter, CacheDistributedInvalidationService
 *  CACHE_L2_ADAPTER                    | MultiLayerCacheAdapter (optional)
 *  CACHE_DISTRIBUTED_INVALIDATION_TOKEN| CacheDistributedInvalidationService (optional)
 *  CACHE_METRICS_RECORDER              | CacheMetricsService (optional)
 *  CACHE_SERIALIZER_TOKEN              | CacheSerializerService (optional)
 */

// ─── Core Module ──────────────────────────────────────────────────────────────

/**
 * Carries the CacheModuleOptions object through the DI container.
 * Injected into CacheService, adapters, and metrics service.
 *
 * Bound automatically by CacheModule.forRoot() and forRootAsync().
 * Use a Symbol to guarantee uniqueness across the process — no risk of
 * accidental string collision with other modules.
 */
export const CACHE_MODULE_OPTIONS = Symbol('CACHE_MODULE_OPTIONS');

// ─── Optional integrations ────────────────────────────────────────────────────

/**
 * Optional ILogger implementation.
 *
 * Wire up:
 *   { provide: CACHE_LOGGER_TOKEN, useExisting: LoggerService }
 *
 * When absent: cache operations run silently (no log output).
 * The injected class only needs to satisfy the local ILogger interface
 * (info / warn / error / debug / child) — no hard import of LoggerModule required.
 */
export const CACHE_LOGGER_TOKEN = 'CACHE_LOGGER_TOKEN';

/**
 * Optional IEventPublisher implementation.
 *
 * Wire up:
 *   { provide: CACHE_EVENTS_TOKEN, useExisting: EventsService }
 *
 * When absent: cache lifecycle events are not published to the event bus.
 * Reserved for future use — CacheService currently checks for it but does not
 * publish yet. Wiring it in advance costs nothing and avoids a future breaking change.
 */
export const CACHE_EVENTS_TOKEN = 'CACHE_EVENTS_TOKEN';

// ─── Adapter layer ────────────────────────────────────────────────────────────

/**
 * L1 (in-memory) adapter token — used by MultiLayerCacheAdapter.
 *
 * Bound automatically by CacheModule when multiLayer config is present:
 *   { provide: CACHE_L1_ADAPTER, useClass: InMemoryCacheAdapter }
 *
 * Also injected by CacheDistributedInvalidationService to apply incoming
 * invalidation broadcasts directly to the local in-memory store.
 */
export const CACHE_L1_ADAPTER = 'CACHE_L1_ADAPTER';

/**
 * L2 (distributed / persistent) adapter token — used by MultiLayerCacheAdapter.
 *
 * NOT bound by CacheModule — must be provided externally by the RedisModule
 * (or any module that registers a CacheAdapter under this token):
 *   { provide: CACHE_L2_ADAPTER, useClass: RedisCacheAdapter }
 *
 * MultiLayerCacheAdapter marks this as @Optional() — the system degrades
 * gracefully to L1-only when no L2 is registered.
 */
export const CACHE_L2_ADAPTER = 'CACHE_L2_ADAPTER';

// ─── Advanced infrastructure ──────────────────────────────────────────────────

/**
 * Optional IDistributedInvalidationAdapter.
 *
 * When provided, CacheDistributedInvalidationService uses this adapter to:
 *   - Subscribe to a Redis pub/sub channel on bootstrap.
 *   - Broadcast tag / key / pattern / clear invalidations to all pods.
 *   - Apply incoming broadcasts to the local L1 cache immediately.
 *
 * Wire up (from RedisModule):
 *   { provide: CACHE_DISTRIBUTED_INVALIDATION_TOKEN, useClass: RedisPubSubInvalidationAdapter }
 *
 * When absent: cross-pod L1 invalidation is disabled. Each pod's L1 cache
 * stays consistent only via TTL expiry or direct local invalidation.
 */
export const CACHE_DISTRIBUTED_INVALIDATION_TOKEN = 'CACHE_DISTRIBUTED_INVALIDATION_TOKEN';

/**
 * Optional ICacheMetricsRecorder.
 *
 * When provided, CacheMetricsService forwards every counter / timing / gauge
 * to this recorder on every cache operation.
 *
 * Wire up (Prometheus / prom-client):
 *   {
 *     provide: CACHE_METRICS_RECORDER,
 *     useValue: {
 *       increment: (metric, value, labels) => counter(metric, labels).inc(value ?? 1),
 *       timing:    (metric, ms,    labels) => histogram(metric, labels).observe(ms / 1000),
 *       gauge:     (metric, value, labels) => gauge(metric, labels).set(value),
 *     },
 *   }
 *
 * When absent: CacheMetricsService still tracks everything in-process.
 * Snapshots are available via CacheService.getHealthSnapshot().metrics.
 */
export const CACHE_METRICS_RECORDER = 'CACHE_METRICS_RECORDER';

/**
 * Optional ICacheSerializer.
 *
 * When provided, CacheSerializerService uses this strategy for all
 * value serialization / deserialization (primarily in Redis adapters).
 *
 * Wire up (MessagePack):
 *   { provide: CACHE_SERIALIZER_TOKEN, useClass: MessagePackCacheSerializer }
 *
 * When absent: JsonCacheSerializer is used (handles Date, BigInt, Buffer,
 * Map, Set, Error, circular-reference fallback).
 */
export const CACHE_SERIALIZER_TOKEN = 'CACHE_SERIALIZER_TOKEN';
