import {
  CacheKey,
  CacheTag,
  CacheSetOptions,
  CacheStats,
  ICacheEntry,
  TtlSeconds,
  CacheEntryMetadata,
} from './cache.types';

// ─── Cache Adapter Contract ───────────────────────────────────────────────────


export interface ICacheAdapter {
  /**
   * Retrieve an entry by key.
   * Returns undefined if the key does not exist or has expired.
   * MUST NOT return stale expired entries — lazy eviction is acceptable
   * but callers must receive undefined for any expired key.
   */
  get<T>(key: CacheKey): Promise<ICacheEntry<T> | undefined>;

  /**
   * Store a value under the given key.
   * If the key already exists it is unconditionally overwritten.
   * The stored entry is treated as immutable after this call.
   */
  set<T>(key: CacheKey, value: T, options?: CacheSetOptions): Promise<ICacheEntry<T>>;

  /**
   * Delete a single key.
   * Returns true if the key existed and was removed; false if not found.
   */
  delete(key: CacheKey): Promise<boolean>;

  /**
   * Delete multiple keys in a single call.
   * Returns the count of keys that actually existed and were removed.
   */
  deleteMany(keys: CacheKey[]): Promise<number>;

  /**
   * Returns true if the key exists and has not expired.
   */
  has(key: CacheKey): Promise<boolean>;

  /**
   * Remove ALL entries from the cache.
   * Use with caution — clears across all namespaces.
   */
  clear(): Promise<void>;

  /**
   * Delete all keys whose string representation matches the given glob pattern.
   *
   * Supported wildcards:
   *   *  — any characters except ':'
   *   ** — any characters including ':'
   *   ?  — any single character except ':'
   *
   * For Redis adapters, this maps to SCAN + pattern match.
   * Returns the number of keys deleted.
   */
  deleteByPattern(pattern: string): Promise<number>;

  /**
   * Delete all entries associated with the given tag.
   * Returns the count of deleted entries.
   *
   * Adapters without native tag support must maintain an internal
   * tag → Set<CacheKey> index (as the in-memory adapter does).
   */
  deleteByTag(tag: CacheTag): Promise<number>;

  /**
   * Returns all keys currently stored (including expired-but-not-yet-evicted).
   * Used for pattern matching, diagnostics, and full sweeps.
   */
  keys(): Promise<CacheKey[]>;

  /**
   * Returns cumulative stats for this adapter.
   */
  getStats(): Promise<CacheStats>;

  /** Human-readable adapter name — used in health snapshots and logs. */
  readonly adapterName: string;

  /** Lifecycle hook — called once at application bootstrap. */
  onInit?(): void | Promise<void>;

  /** Lifecycle hook — called during graceful shutdown. */
  onDestroy?(): void | Promise<void>;
}

// ─── Cache Entry Init ─────────────────────────────────────────────────────────

/**
 * Input shape for BaseCacheEntry constructor.
 * createdAt and expiresAt are computed automatically if not provided.
 */
export interface ICacheEntryInit<T> {
  key:         CacheKey;
  value:       T;
  ttlSeconds?: TtlSeconds;
  tags?:       CacheTag[];
  metadata?:   CacheEntryMetadata;
  /** Override auto-generated createdAt (useful for replay / testing). */
  createdAt?:  string;
}

// ─── Native Pattern Support ───────────────────────────────────────────────────

/**
 * IPatternCapableAdapter
 *
 * Marker interface for adapters with native pattern-key support (e.g., Redis SCAN).
 * When detected by CacheService, deleteByPattern() delegates to the adapter's
 * native implementation instead of the generic key-scan fallback.
 */
export interface IPatternCapableAdapter {
  readonly supportsNativePattern: true;
  nativeDeleteByPattern(pattern: string): Promise<number>;
}

// ─── Distributed Invalidation ─────────────────────────────────────────────────

/**
 * IDistributedInvalidationAdapter

 */
export interface IDistributedInvalidationAdapter {
  subscribeToInvalidations(
    handler: (payload: InvalidationPayload) => void,
  ): void | Promise<void>;

  broadcastInvalidation(payload: InvalidationPayload): void | Promise<void>;
}

export type InvalidationPayload =
  | { type: 'key';     key: CacheKey }
  | { type: 'tag';     tag: CacheTag }
  | { type: 'pattern'; pattern: string }
  | { type: 'clear' };

// ─── TTL-Aware Extension ──────────────────────────────────────────────────────

/**
 * IRemainingTtlAdapter
 */
export interface IRemainingTtlAdapter {
  getRemainingTtlMs(key: CacheKey): Promise<number | undefined>;
}

export { ICacheEntry };
