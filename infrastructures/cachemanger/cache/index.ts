// ─── Module ───────────────────────────────────────────────────────────────────
export { CacheModule }                              from './cache.module';
export type { CacheModuleAsyncOptions }             from './cache.module';

// ─── Service ──────────────────────────────────────────────────────────────────
export { CacheService }                             from './cache.service';

// ─── Adapters ─────────────────────────────────────────────────────────────────
export { CacheAdapter }                             from './cache.adapter';
export { InMemoryCacheAdapter }                     from './in-memory-cache.adapter';
export { MultiLayerCacheAdapter }                   from './multi-layer-cache.adapter';

// ─── Base Entry ───────────────────────────────────────────────────────────────
export { BaseCacheEntry }                           from './base-cache-entry';

// ─── Decorators ───────────────────────────────────────────────────────────────
export {
  Cacheable,
  InvalidateCache,
  CacheInterceptor,
  HttpCacheOptions,
  CACHEABLE_METADATA_KEY,
  INVALIDATE_CACHE_METADATA_KEY,
  HTTP_CACHE_OPTIONS_KEY,
}                                                   from './cache.decorator';
export type {
  CacheableOptions,
  InvalidateCacheOptions,
  HttpCacheConfig,
}                                                   from './cache.decorator';

// ─── Interfaces ───────────────────────────────────────────────────────────────
export type {
  ICacheAdapter,
  ICacheEntryInit,
  IPatternCapableAdapter,
  IDistributedInvalidationAdapter,
  IRemainingTtlAdapter,
  InvalidationPayload,
}                                                   from './cache.interface';

// ─── Types ────────────────────────────────────────────────────────────────────
export type {
  ICacheEntry,
  CacheKey,
  CacheTag,
  TtlSeconds,
  CacheSetOptions,
  CacheGetResult,
  CacheEntryMetadata,
  CacheStats,
  CacheHealthSnapshot,
  CacheModuleOptions,
  MultiLayerOptions,
  CircuitBreakerConfig,
  CacheErrorContext,
  CacheHooks,
}                                                   from './cache.types';

// ─── Tokens ──────────────────────────────────────────────────────────────────
export {
  CACHE_MODULE_OPTIONS,
  CACHE_LOGGER_TOKEN,
  CACHE_EVENTS_TOKEN,
  CACHE_L1_ADAPTER,
  CACHE_L2_ADAPTER,
  CACHE_DISTRIBUTED_INVALIDATION_TOKEN,
  CACHE_METRICS_RECORDER,
  CACHE_SERIALIZER_TOKEN,
}                                                   from './cache.tokens';

// ─── Constants ────────────────────────────────────────────────────────────────
export {
  CACHE_INVALIDATION_CHANNEL,
  DEFAULT_TTL_SECONDS,
  DEFAULT_MAX_KEYS,
  DEFAULT_SWEEP_INTERVAL_MS,
  DEFAULT_SAFE_MODE,
  CACHE_KEY_SEPARATOR,
  INTERNAL_TAG_PREFIX,
  SYSTEM_TAGS,
  STAMPEDE_TIMEOUT_MS,
  MAX_KEY_LENGTH,
}                                                   from './cache.constants';
export type { SystemTag }                           from './cache.constants';

// ─── Utilities ────────────────────────────────────────────────────────────────
export {
  buildCacheKey,
  hashCacheKey,
  buildCacheTag,
  validateCacheKey,
  normalizeCacheOptions,
  computeExpiresAt,
  isExpired,
  remainingTtlMs,
  remainingTtlSeconds,
  globToRegex,
  matchesPattern,
  filterKeysByPattern,
  safeSerializeValue,
  safeDeserializeValue,
  mergeCacheMetadata,
  isoNow,
}                                                   from './cache.utils';

// ─── Stampede Guard ───────────────────────────────────────────────────────────
export { CacheStampedeGuard, CacheStampedeTimeoutError } from './cache.stampede';

// ─── Circuit Breaker ──────────────────────────────────────────────────────────
export { CacheCircuitBreaker, CacheCircuitOpenError } from './cache-circuit-breaker';
export type { CircuitBreakerSnapshot, CircuitBreakerOptions } from './cache-circuit-breaker';

// ─── Metrics ──────────────────────────────────────────────────────────────────
export { CacheMetricsService }                      from './cache.metrics';
export type {
  ICacheMetricsRecorder,
  CacheMetricsSnapshot,
  MetricLabels,
}                                                   from './cache.metrics';
export { CACHE_METRIC_NAMES }                       from './cache.metrics';

// ─── Serializer ───────────────────────────────────────────────────────────────
export { CacheSerializerService, JsonCacheSerializer } from './cache.serializer';
export type { ICacheSerializer }                    from './cache.serializer';

// ─── Distributed Invalidation ─────────────────────────────────────────────────
export { CacheDistributedInvalidationService }      from './cache-distributed-invalidation.service';
