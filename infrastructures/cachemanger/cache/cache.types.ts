// ─── Branded Identity Types ───────────────────────────────────────────────────

/**
 * Branded string type — forces cache keys through `buildCacheKey()` or an
 * explicit cast, preventing raw arbitrary strings at call sites.
 *
 * Convention: colon-separated namespaces.
 * e.g. 'users:profile:abc123', 'feed:home:user42:page1'
 */
export type CacheKey = string & { readonly __brand: 'CacheKey' };

/**
 * Branded string type for cache tags.
 * Tags group related entries for bulk invalidation.
 *
 * e.g. 'user:abc123', 'feed', 'product:sku-001'
 */
export type CacheTag = string & { readonly __brand: 'CacheTag' };

// ─── TTL ──────────────────────────────────────────────────────────────────────

/**
 * TTL expressed in seconds.
 * 0 or omitted = no expiry (entry lives until explicitly deleted or cleared).
 */
export type TtlSeconds = number;

// ─── Cache Entry ──────────────────────────────────────────────────────────────

/**
 * The full envelope stored and retrieved for every cached value.
 * T — the type of the cached value.
 *
 * Values are shallow-frozen inside the in-memory adapter to prevent
 * post-storage mutation. Redis adapters serialise/deserialise via JSON.
 * Callers MUST NOT mutate values retrieved from the cache.
 */
export interface ICacheEntry<T = unknown> {
  readonly key:        CacheKey;
  readonly value:      T;
  /** ISO-8601 timestamp of when this entry was stored. */
  readonly createdAt:  string;
  /**
   * ISO-8601 expiry timestamp. Undefined = entry never expires.
   */
  readonly expiresAt?: string;
  /** TTL in seconds at time of storage. Undefined / 0 = no expiry. */
  readonly ttlSeconds?: TtlSeconds;
  /** Tags for bulk invalidation. */
  readonly tags?: ReadonlyArray<CacheTag>;
  /**
   * Arbitrary metadata: requestId, correlationId, actorId, routing hints.
   * NEVER store secrets (tokens, passwords) in metadata.
   */
  readonly metadata?: CacheEntryMetadata;
  /**
   * Layer this entry was read from in a multi-layer setup.
   * Undefined for single-adapter setups.
   */
  readonly layer?: 'L1' | 'L2';
}

// ─── Metadata ─────────────────────────────────────────────────────────────────

export type CacheEntryMetadata = Record<string, unknown>;

// ─── Set Options ──────────────────────────────────────────────────────────────

export interface CacheSetOptions {
  /**
   * Time-to-live in seconds.
   * 0 / omitted → falls back to module defaultTtlSeconds, then 0 (no expiry).
   */
  ttlSeconds?: TtlSeconds;

  /** Tags associated with this entry for bulk invalidation. */
  tags?: CacheTag[];

  /** Arbitrary metadata stored with the entry. */
  metadata?: CacheEntryMetadata;

  /**
   * When true, this entry is written to L2 (Redis) only — L1 (in-memory)
   * is skipped. Useful for large objects that should not occupy in-memory space.
   */
  skipL1?: boolean;
}

// ─── Get Result (discriminated union) ────────────────────────────────────────

export type CacheGetResult<T> =
  | { hit: true;  value: T;          entry: ICacheEntry<T> }
  | { hit: false; value: undefined;  entry: undefined       };

// ─── Stats ────────────────────────────────────────────────────────────────────

/**
 * Cumulative stats snapshot. Counters are monotonically increasing —
 * they reset only on adapter re-initialisation.
 */
export interface CacheStats {
  /** Total keys currently stored (may include expired-but-not-yet-evicted). */
  totalKeys:            number;
  hits:                 number;
  misses:               number;
  sets:                 number;
  deletes:              number;
  expirations:          number;
  patternInvalidations: number;
  tagInvalidations:     number;
  /** ISO-8601 timestamp of adapter initialisation. */
  startedAt:            string;
  /** ISO-8601 snapshot timestamp. */
  capturedAt:           string;
}

// ─── Forward-reference type aliases (avoids circular imports) ────────────────
// These are structural aliases — the actual types live in their respective files.
// Using 'unknown' fallback keeps cache.types.ts free of circular dependencies.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type CircuitBreakerSnapshotRef = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type CacheMetricsSnapshotRef   = any;

/**
 * Health snapshot with adapter information.
 * Extends CacheStats with per-layer stats for multi-layer setups.
 */
export interface CacheHealthSnapshot {
  status:      'healthy' | 'degraded' | 'unavailable';
  adapterName: string;
  capturedAt:  string;
  stats:       CacheStats;
  /**
   * Per-layer stats — populated only when MultiLayerCacheAdapter is active.
   */
  layers?: {
    L1?: CacheStats;
    L2?: CacheStats;
  };
  /**
   * Circuit breaker state for L2 — populated only when MultiLayerCacheAdapter is active.
   * status 'degraded' is set automatically when circuit is OPEN.
   */
  circuitBreaker?: CircuitBreakerSnapshotRef;
  /**
   * In-process metrics snapshot — populated when CacheMetricsService is active.
   * Always present unless the metrics service is explicitly disabled.
   */
  metrics?: CacheMetricsSnapshotRef;
}

// ─── Module Configuration ─────────────────────────────────────────────────────

export interface CacheModuleOptions {
  /**
   * Default TTL applied to all set() / getOrSet() calls that omit TTL.
   * 0 / omitted → no default expiry.
   * @default 0
   */
  defaultTtlSeconds?: TtlSeconds;

  /**
   * Maximum TTL cap. Any set() with ttlSeconds > maxTtlSeconds is silently clamped.
   * 0 / omitted → no cap.
   */
  maxTtlSeconds?: TtlSeconds;

  /**
   * Maximum keys held by the in-memory adapter.
   * Triggers LRU eviction when reached.
   * @default 10_000
   */
  maxKeys?: number;

  /**
   * Background sweep interval (ms) for proactive TTL eviction in the in-memory adapter.
   * @default 60_000 (1 minute)
   */
  sweepIntervalMs?: number;

  /**
   * When true, adapter errors are swallowed — callers receive fallback values.
   * When false, errors propagate to callers.
   * @default true
   */
  safeMode?: boolean;

  /**
   * Called on any non-fatal adapter error.
   * Wire up LoggerService or Sentry here.
   */
  onError?: (ctx: CacheErrorContext) => void;

  /**
   * Optional hooks for metrics, tracing, and audit.
   * Hook errors are swallowed and never affect cache operations.
   */
  hooks?: CacheHooks;

  /**
   * Multi-layer (L1 + L2) configuration.
   * When provided and L2 adapter is registered, MultiLayerCacheAdapter is used.
   */
  multiLayer?: MultiLayerOptions;
}

// ─── Multi-Layer Options ──────────────────────────────────────────────────────

export interface MultiLayerOptions {
  /**
   * When an L2 hit is found, whether to automatically backfill L1.
   * Recommended: true — keeps the hot path warm in memory.
   * @default true
   */
  backfillL1OnL2Hit?: boolean;

  /**
   * TTL applied to L1 backfilled entries (typically shorter than L2 TTL
   * to ensure L1 stays fresh relative to L2).
   * Undefined → uses the same TTL as the L2 entry's remaining TTL.
   */
  l1BackfillTtlSeconds?: TtlSeconds;

  /**
   * Write strategy:
   *   'write-through'  — write to L1 and L2 atomically on every set().
   *   'write-around'   — write to L2 only; L1 is populated lazily on next read (via backfill).
   *
   * Recommendation: 'write-through' for small/frequent data; 'write-around' for large objects.
   * @default 'write-through'
   */
  writeStrategy?: 'write-through' | 'write-around';

  /** Circuit breaker configuration for L2. */
  circuitBreaker?: CircuitBreakerConfig;
}

// ─── Circuit Breaker Config ───────────────────────────────────────────────────

export interface CircuitBreakerConfig {
  /**
   * Consecutive L2 failures to OPEN the circuit.
   * @default 5
   */
  failureThreshold?: number;

  /**
   * Consecutive successes in HALF_OPEN to CLOSE the circuit.
   * @default 2
   */
  successThreshold?: number;

  /**
   * Duration (ms) the circuit stays OPEN before probing.
   * @default 30_000
   */
  openDurationMs?: number;
}

// ─── Error Context ────────────────────────────────────────────────────────────

export interface CacheErrorContext {
  operation:  'get' | 'set' | 'delete' | 'has' | 'clear' | 'invalidate';
  key?:       CacheKey;
  error:      unknown;
  occurredAt: string;
}

// ─── Cache Hooks ──────────────────────────────────────────────────────────────

/**
 * Optional lifecycle hooks for observability — metrics, tracing, audit.
 * Errors thrown in hooks are always swallowed.
 */
export interface CacheHooks {
  onHit?:              (key: CacheKey, entry: ICacheEntry)      => void | Promise<void>;
  onMiss?:             (key: CacheKey)                          => void | Promise<void>;
  onSet?:              (key: CacheKey, entry: ICacheEntry)      => void | Promise<void>;
  onDelete?:           (key: CacheKey)                          => void | Promise<void>;
  onExpire?:           (key: CacheKey)                          => void | Promise<void>;
  onPatternInvalidate?: (pattern: string, count: number)          => void | Promise<void>;
  onTagInvalidate?:    (tag: CacheTag, count: number)           => void | Promise<void>;
  onWarm?:             (key: CacheKey)                          => void | Promise<void>;
  /** Fired when an L2 hit triggers an L1 backfill. */
  onL1Backfill?:       (key: CacheKey)                          => void | Promise<void>;
}
