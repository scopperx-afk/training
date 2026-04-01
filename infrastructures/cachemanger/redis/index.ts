// ─── Module ───────────────────────────────────────────────────────────────────
export { RedisModule }                        from './redis.module';
export type { RedisModuleAsyncOptions }       from './redis.module';

// ─── Services ────────────────────────────────────────────────────────────────
export { RedisService }                       from './redis.service';
export { RedisPubSubService }                 from './redis.pubsub';
export type {
  PubSubMessage, PublishOptions, TypedPubSubHandler,
}                                             from './redis.pubsub';

// ─── Health ───────────────────────────────────────────────────────────────────
export { RedisHealthIndicator }               from './redis.health';
export type { RedisHealthOptions }            from './redis.health';

// ─── Adapters ────────────────────────────────────────────────────────────────
export { RedisAdapter }                       from './adapters/redis.adapter';
export { IoRedisAdapter }                     from './adapters/ioredis.adapter';

// ─── Integrations ────────────────────────────────────────────────────────────
export { RedisCacheAdapter }                  from './integrations/redis-cache.adapter';
export { RedisPubSubInvalidationAdapter }     from './integrations/redis-pubsub-invalidation.adapter';

// ─── Serializer ───────────────────────────────────────────────────────────────
export { RedisSerializerService, RedisJsonSerializer } from './redis.serializer';
export type { IRedisSerializer }              from './redis.serializer';

// ─── Tokens ───────────────────────────────────────────────────────────────────
export {
  REDIS_MODULE_OPTIONS,
  REDIS_ADAPTER_TOKEN,
  REDIS_CLIENT_TOKEN,
  REDIS_LOGGER_TOKEN,
  REDIS_METRICS_TOKEN,
  BULLMQ_REDIS_CLIENT,   // <-- Queue module imports this, not from bullmq-queue.adapter
  EVENTS_REDIS_CLIENT,   // <-- Events module imports this
}                                             from './redis.tokens';

// ─── Types ────────────────────────────────────────────────────────────────────
export type {
  RedisModuleOptions, RedisConnectionOptions, RedisRetryOptions,
  RedisConnectionState, RedisHealthSnapshot, RedisStats,
  RedisSetOptions, RedisScanOptions, PubSubHandler, PubSubSubscription,
}                                             from './redis.types';

// ─── Interfaces ───────────────────────────────────────────────────────────────
export type { IRedisAdapter, IRedisLogger, IRedisMetricsRecorder } from './redis.interface';

// ─── Errors ───────────────────────────────────────────────────────────────────
export {
  RedisError, RedisConnectionError, RedisMaxRetriesError,
  RedisAuthError, RedisCommandError, RedisCommandTimeoutError,
  RedisSerializationError, RedisDeserializationError,
  RedisPubSubError, RedisConfigurationError,
  isRedisError, isRetryableRedisError, isFatalRedisError,
}                                             from './redis.errors';

// ─── Constants ────────────────────────────────────────────────────────────────
export {
  DEFAULT_REDIS_HOST, DEFAULT_REDIS_PORT,
  DEFAULT_SCAN_COUNT, MAX_SCAN_KEYS,
  TAG_INDEX_PREFIX, DEFAULT_CACHE_INVALIDATION_CHANNEL,
  REDIS_METRIC_NAMES,
}                                             from './redis.constants';

// ─── Utils ────────────────────────────────────────────────────────────────────
export {
  buildRedisKey, buildTagKey, globToRedisPattern, matchesGlob,
  safeJsonStringify, safeJsonParse,
  ttlToSeconds, pttlToMs, buildChannel, sha1, isoNow,
}                                             from './redis.utils';
