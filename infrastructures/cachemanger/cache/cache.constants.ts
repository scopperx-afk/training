import { TtlSeconds } from './cache.types';

/**
 * cache.constants.ts
 *
 * Runtime defaults, naming conventions, and reserved values.
 * DI injection tokens live in cache.tokens.ts — not here.
 */

// ─── Re-export tokens for backwards compatibility ─────────────────────────────
// Consumers who already import tokens from cache.constants.ts will not break.
// New code should import directly from cache.tokens.ts.
export {
  CACHE_MODULE_OPTIONS,
  CACHE_LOGGER_TOKEN,
  CACHE_EVENTS_TOKEN,
  CACHE_L1_ADAPTER,
  CACHE_L2_ADAPTER,
  CACHE_DISTRIBUTED_INVALIDATION_TOKEN,
  CACHE_METRICS_RECORDER,
  CACHE_SERIALIZER_TOKEN,
} from './cache.tokens';

// ─── Numeric defaults ─────────────────────────────────────────────────────────

/** Default TTL when none is specified and no module default is configured (0 = no expiry). */
export const DEFAULT_TTL_SECONDS: TtlSeconds = 0;

/** Default maximum number of keys in the in-memory adapter before LRU eviction. */
export const DEFAULT_MAX_KEYS: number = 10_000;

/** Default background sweep interval in the in-memory adapter. */
export const DEFAULT_SWEEP_INTERVAL_MS: number = 60_000; // 1 minute

/** Default safe mode — adapter errors are swallowed, callers never crash. */
export const DEFAULT_SAFE_MODE: boolean = true;

// ─── Stampede protection ──────────────────────────────────────────────────────

/**
 * Maximum time (ms) a stampede-guard factory may run before timing out.
 * Prevents hung factories from blocking all concurrent callers indefinitely.
 * Override per-call via CacheStampedeGuard.run(..., timeoutMs).
 */
export const STAMPEDE_TIMEOUT_MS = 30_000;

// ─── Key & tag naming conventions ────────────────────────────────────────────

/**
 * Colon-separated namespace convention for cache keys.
 *   e.g. 'users:profile:abc123', 'feed:home:user42:page:1'
 * The adapter treats keys as opaque strings — this is a convention only.
 */
export const CACHE_KEY_SEPARATOR = ':' as const;

/**
 * Prefix reserved for internal tag-index keys in adapters that share the key
 * namespace for tag metadata (e.g. Redis hashes).
 * Domain consumers MUST NOT use this prefix.
 */
export const INTERNAL_TAG_PREFIX = '__cache_tag__' as const;

/**
 * Redis pub/sub channel name for distributed L1 cache invalidation.
 * All pods subscribe to this channel and flush their local L1 caches
 * when an invalidation message is received.
 */
export const CACHE_INVALIDATION_CHANNEL = '__cache_invalidation__' as const;

// ─── System tags ─────────────────────────────────────────────────────────────

/**
 * Built-in tags reserved by the infrastructure layer.
 * Domain modules MUST NOT use these tag names.
 */
export const SYSTEM_TAGS = {
  /** Applied to every entry populated by CacheService.warm(). */
  WARMED: '__warmed__' as const,
  /** Applied to entries that should survive CacheService.clear(). */
  PINNED: '__pinned__' as const,
} as const;

export type SystemTag = (typeof SYSTEM_TAGS)[keyof typeof SYSTEM_TAGS];

// ─── Key validation ───────────────────────────────────────────────────────────

/** Maximum cache key length in bytes. Redis supports up to 512 MB; we enforce a practical cap. */
export const MAX_KEY_LENGTH = 512;
