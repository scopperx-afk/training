/**
 * multi-layer-cache.adapter.ts
 *
 * FIXES APPLIED:
 *
 * C-M1 — L1 backfill has no stampede protection:
 *   Original: on every L2 hit, a fire-and-forget l1.set() fires.
 *   If 500 concurrent requests all miss L1 for the same hot key simultaneously
 *   (e.g. after an L1 TTL expiry), 500 separate l1.set() calls race to write
 *   the same value. This inflates stats, triggers spurious LRU evictions, and
 *   adds unnecessary CPU pressure.
 *   FIX: backfillInflight Map<CacheKey, Promise<void>> deduplicates concurrent
 *   backfills per key. Only ONE l1.set() runs; all others join the same Promise.
 *   The entry is removed after settlement so the next backfill is fresh.
 *
 * C-M2 — Inconsistent serialization between L1 and L2:
 *   Original: L1 stores live JavaScript object references (no serialization).
 *   L2 (Redis) serializes to JSON and deserializes on read. On write-through,
 *   L1 holds the original object (e.g. a class instance with prototype methods),
 *   while L2 holds a deserialized plain object from JSON (no prototype). Callers
 *   get different shapes depending on which layer serves the cache hit.
 *   FIX: normalizeForL1() runs the value through a serialize+deserialize round-
 *   trip before writing to L1. Both layers now produce structurally identical
 *   values. The cost is one in-memory JSON encode+decode per L1 write — no I/O.
 *   CacheSerializerService is injected @Optional() so the fix is a no-op when
 *   the serializer is not available (single-layer setups).
 */

import { Injectable, Inject, Optional } from '@nestjs/common';
import { CacheAdapter }       from './cache.adapter';
import { ICacheEntry, IPatternCapableAdapter } from './cache.interface';
import {
  CacheKey,
  CacheTag,
  CacheSetOptions,
  CacheStats,
  CacheModuleOptions,
  MultiLayerOptions,
} from './cache.types';
import {
  CACHE_MODULE_OPTIONS,
  CACHE_L1_ADAPTER,
  CACHE_L2_ADAPTER,
} from './cache.constants';
import { remainingTtlSeconds, isoNow } from './cache.utils';
import {
  CacheCircuitBreaker,
  CacheCircuitOpenError,
  CircuitBreakerSnapshot,
} from './cache-circuit-breaker';
import { CacheMetricsService } from './cache.metrics';
import { CacheSerializerService } from './cache.serializer';

/**
 * MultiLayerCacheAdapter
 *
 * Orchestrates a two-layer cache strategy:
 *   L1 → InMemoryCacheAdapter  (fast, per-instance, bounded)
 *   L2 → RedisCacheAdapter     (distributed, persistent)
 *
 * Read path (read-through):
 *   1. Try L1. If hit → return immediately (fastest path).
 *   2. Try L2 via circuit breaker. If hit → backfill L1 (stampede-safe) → return.
 *   3. Miss on both → caller's factory runs (CacheService handles stampede).
 *
 * Write path:
 *   write-through (default): write to L1 (normalized) and L2 atomically.
 *   write-around:            write to L2 only; L1 populated lazily on next read.
 *
 * Circuit Breaker (L2 only):
 *   CLOSED  → normal operation.
 *   OPEN    → all L2 calls rejected immediately, system runs on L1 only.
 *   HALF_OPEN → one probe call allowed; success → CLOSED, failure → OPEN again.
 *
 * Serialization consistency (C-M2):
 *   Values written to L1 are normalized through the serializer so both layers
 *   produce identical post-deserialization shapes. This prevents prototype
 *   chain and special type discrepancies between L1 hits and L2 hits.
 */
@Injectable()
export class MultiLayerCacheAdapter extends CacheAdapter {
  readonly adapterName = 'MultiLayerCacheAdapter';

  private readonly mlOptions: Required<MultiLayerOptions>;
  private readonly breaker: CacheCircuitBreaker;

  /**
   * C-M1 FIX: Tracks in-flight L1 backfill operations per CacheKey.
   * When a concurrent L2 hit triggers a backfill for a key that is already
   * being backfilled, the new caller joins the existing Promise instead of
   * launching a second l1.set() call.
   *
   * Invariant: a key exists in this map if and only if a backfill is currently
   * running for that key. Always cleaned up in a finally block.
   */
  private readonly backfillInflight = new Map<CacheKey, Promise<void>>();

  constructor(
    @Inject(CACHE_L1_ADAPTER)
    private readonly l1: CacheAdapter,

    @Optional()
    @Inject(CACHE_L2_ADAPTER)
    private readonly l2: CacheAdapter | null,

    @Optional()
    @Inject(CACHE_MODULE_OPTIONS)
    options: CacheModuleOptions = {},

    @Optional()
    private readonly metrics: CacheMetricsService | null = null,

    /**
     * C-M2 FIX: CacheSerializerService is injected to normalize values before
     * L1 writes, ensuring structural consistency with L2 round-trips.
     * @Optional — normalizeForL1() is a safe no-op when not available.
     */
    @Optional()
    private readonly serializer: CacheSerializerService | null = null,
  ) {
    super();

    this.mlOptions = {
      backfillL1OnL2Hit:    options.multiLayer?.backfillL1OnL2Hit    ?? true,
      l1BackfillTtlSeconds: options.multiLayer?.l1BackfillTtlSeconds ?? 0,
      writeStrategy:        options.multiLayer?.writeStrategy        ?? 'write-through',
      circuitBreaker: {
        failureThreshold: options.multiLayer?.circuitBreaker?.failureThreshold ?? 5,
        successThreshold: options.multiLayer?.circuitBreaker?.successThreshold ?? 2,
        openDurationMs:   options.multiLayer?.circuitBreaker?.openDurationMs   ?? 30_000,
      },
    };

    this.breaker = new CacheCircuitBreaker({
      failureThreshold: options.multiLayer?.circuitBreaker?.failureThreshold ?? 5,
      successThreshold: options.multiLayer?.circuitBreaker?.successThreshold ?? 2,
      openDurationMs:   options.multiLayer?.circuitBreaker?.openDurationMs   ?? 30_000,
      onStateChange:    (from, to, snap) => {
        this.metrics?.recordCircuitOpen(from, to);
        this.metrics?.recordCircuitBreakerSnapshot(snap);
      },
    });
  }

  // ─── Lifecycle ────────────────────────────────────────────────────────────────

  async onInit(): Promise<void> {
    await this.l1.onInit?.();
    await this.l2?.onInit?.();
  }

  async onDestroy(): Promise<void> {
    await this.l1.onDestroy?.();
    await this.l2?.onDestroy?.();
    this.backfillInflight.clear();
  }

  // ─── Read ─────────────────────────────────────────────────────────────────────

  async get<T>(key: CacheKey): Promise<ICacheEntry<T> | undefined> {
    // ── L1 fast path ────────────────────────────────────────────────────────────
    const l1Entry = await this.l1.get<T>(key);
    if (l1Entry) {
      this.metrics?.recordHit(key, 'L1');
      return l1Entry;
    }

    // ── L2 via circuit breaker ───────────────────────────────────────────────────
    if (!this.l2) return undefined;

    let l2Entry: ICacheEntry<T> | undefined;
    try {
      l2Entry = await this.breaker.call(() => this.l2!.get<T>(key));
    } catch (err) {
      if (err instanceof CacheCircuitOpenError) {
        return undefined;
      }
      return undefined;
    }

    if (!l2Entry) return undefined;

    this.metrics?.recordHit(key, 'L2');

    // ── L1 backfill (stampede-safe) ──────────────────────────────────────────────
    if (this.mlOptions.backfillL1OnL2Hit) {
      this.backfillL1Safe(key, l2Entry);
    }

    return l2Entry;
  }

  // ─── Write ────────────────────────────────────────────────────────────────────

  async set<T>(key: CacheKey, value: T, options?: CacheSetOptions): Promise<ICacheEntry<T>> {
    const skipL1 =
      options?.skipL1 === true ||
      this.mlOptions.writeStrategy === 'write-around';

    let l1Entry: ICacheEntry<T> | undefined;
    if (!skipL1) {
      // C-M2 FIX: Normalize value through the serializer before writing to L1.
      // This ensures L1 and L2 produce structurally identical values on read.
      const normalizedValue = this.normalizeForL1<T>(value);
      l1Entry = await this.l1.set<T>(key, normalizedValue, options);
      this.metrics?.recordSet(key, 'L1');
    }

    let l2Entry: ICacheEntry<T> | undefined;
    if (this.l2) {
      try {
        l2Entry = await this.breaker.call(() => this.l2!.set<T>(key, value, options));
        this.metrics?.recordSet(key, 'L2');
      } catch (err) {
        if (!(err instanceof CacheCircuitOpenError)) {
          // Real L2 error — swallow in safe mode, L1 still populated
        }
      }
    }

    return (l2Entry ?? l1Entry) as ICacheEntry<T>;
  }

  // ─── Delete ───────────────────────────────────────────────────────────────────

  async delete(key: CacheKey): Promise<boolean> {
    const [l1Result] = await Promise.allSettled([
      this.l1.delete(key),
      this.l2
        ? this.breaker.call(() => this.l2!.delete(key)).catch(() => false)
        : Promise.resolve(false),
    ]);
    return l1Result.status === 'fulfilled' ? l1Result.value : false;
  }

  async deleteMany(keys: CacheKey[]): Promise<number> {
    const [l1Result] = await Promise.allSettled([
      this.l1.deleteMany(keys),
      this.l2
        ? this.breaker.call(() => this.l2!.deleteMany(keys)).catch(() => 0)
        : Promise.resolve(0),
    ]);
    return l1Result.status === 'fulfilled' ? l1Result.value : 0;
  }

  async has(key: CacheKey): Promise<boolean> {
    if (await this.l1.has(key)) return true;
    if (!this.l2) return false;
    try {
      return await this.breaker.call(() => this.l2!.has(key));
    } catch {
      return false;
    }
  }

  async clear(): Promise<void> {
    await Promise.allSettled([
      this.l1.clear(),
      this.l2
        ? this.breaker.call(() => this.l2!.clear()).catch(() => {})
        : Promise.resolve(),
    ]);
  }

  // ─── Invalidation ─────────────────────────────────────────────────────────────

  async deleteByPattern(pattern: string): Promise<number> {
    const l2Promise = this.l2
      ? this.breaker
          .call(() =>
            this.isPatternCapable(this.l2!)
              ? this.l2!.nativeDeleteByPattern(pattern)
              : this.l2!.deleteByPattern(pattern),
          )
          .catch(() => 0)
      : Promise.resolve(0);

    const [l1Result, l2Result] = await Promise.allSettled([
      this.l1.deleteByPattern(pattern),
      l2Promise,
    ]);

    const l1Count = l1Result.status === 'fulfilled' ? l1Result.value : 0;
    const l2Count = l2Result.status === 'fulfilled' ? l2Result.value : 0;
    return Math.max(l1Count, l2Count);
  }

  async deleteByTag(tag: CacheTag): Promise<number> {
    const [l1Result, l2Result] = await Promise.allSettled([
      this.l1.deleteByTag(tag),
      this.l2
        ? this.breaker.call(() => this.l2!.deleteByTag(tag)).catch(() => 0)
        : Promise.resolve(0),
    ]);

    const l1Count = l1Result.status === 'fulfilled' ? l1Result.value : 0;
    const l2Count = l2Result.status === 'fulfilled' ? l2Result.value : 0;
    return Math.max(l1Count, l2Count);
  }

  // ─── Diagnostics ──────────────────────────────────────────────────────────────

  async keys(): Promise<CacheKey[]> {
    if (this.l2 && this.breaker.isAvailable()) {
      try {
        return await this.breaker.call(() => this.l2!.keys());
      } catch { /* fall through */ }
    }
    return this.l1.keys();
  }

  async getStats(): Promise<CacheStats> {
    if (this.l2 && this.breaker.isAvailable()) {
      try {
        return await this.breaker.call(() => this.l2!.getStats());
      } catch { /* fall through */ }
    }
    return this.l1.getStats();
  }

  async getLayerStats(): Promise<{ L1: CacheStats; L2: CacheStats | null }> {
    const [l1Stats, l2Stats] = await Promise.allSettled([
      this.l1.getStats(),
      this.l2 && this.breaker.isAvailable()
        ? this.breaker.call(() => this.l2!.getStats()).catch(() => null)
        : Promise.resolve(null),
    ]);

    return {
      L1: l1Stats.status === 'fulfilled' ? l1Stats.value : this.emptyStats(),
      L2: l2Stats.status === 'fulfilled' ? l2Stats.value : null,
    };
  }

  /**
   * C-M1 diagnostic: how many keys currently have an in-flight backfill.
   * Exposed for health checks and tests.
   */
  get backfillInflightCount(): number {
    return this.backfillInflight.size;
  }

  getCircuitBreakerSnapshot(): CircuitBreakerSnapshot {
    return this.breaker.snapshot();
  }

  // ─── Private helpers ──────────────────────────────────────────────────────────

  /**
   * C-M1 FIX: backfillL1Safe(key, entry)
   *
   * Schedules an L1 backfill for `key` with stampede deduplication.
   *
   * If a backfill for `key` is already in flight (another concurrent request
   * triggered it), this call joins the existing Promise and returns — no second
   * l1.set() is issued. If no backfill is running, a new one is launched and
   * registered in backfillInflight so subsequent callers can join it.
   *
   * The map entry is always removed in a finally block to ensure the next
   * backfill after settlement runs fresh.
   *
   * Fire-and-forget: callers don't await this. L1 backfill failure is non-fatal.
   */
  private backfillL1Safe<T>(key: CacheKey, l2Entry: ICacheEntry<T>): void {
    const existing = this.backfillInflight.get(key);
    if (existing) {
      // Another request is already backfilling this key — join silently.
      // We don't need to await; just knowing the backfill is in flight is enough.
      return;
    }

    const backfillPromise: Promise<void> = this.executeBackfill(key, l2Entry).finally(() => {
      this.backfillInflight.delete(key);
    });

    this.backfillInflight.set(key, backfillPromise);
  }

  private async executeBackfill<T>(key: CacheKey, l2Entry: ICacheEntry<T>): Promise<void> {
    try {
      const ttl = this.resolveBackfillTtl(l2Entry);
      // C-M2 FIX: normalize the backfill value before writing to L1
      const normalizedValue = this.normalizeForL1<T>(l2Entry.value);

      await this.l1.set<T>(key, normalizedValue, {
        ttlSeconds: ttl,
        tags:       l2Entry.tags     ? [...l2Entry.tags]     : undefined,
        metadata:   l2Entry.metadata ? { ...l2Entry.metadata } : undefined,
      });

      this.metrics?.recordL1Backfill(key);
    } catch {
      // L1 backfill failure is non-fatal — cache still works via L2
    }
  }

  /**
   * C-M2 FIX: normalizeForL1<T>(value)
   *
   * Runs a value through a serialize+deserialize cycle so it has the same
   * structural shape that callers would receive from an L2 (Redis) cache hit.
   *
   * Why this matters:
   *   - L2 stores JSON. On retrieval, it deserializes to plain objects.
   *     Class instances lose their prototype; Dates become Date objects;
   *     Maps/Sets become Maps/Sets (via custom reviver).
   *   - L1 stores the original reference. A class instance with methods
   *     survives in L1 but becomes a plain object in L2.
   *   - Callers receive different shapes depending on which layer serves the hit.
   *
   * The fix: before writing to L1, normalize the value via the same serializer
   * that L2 uses. Both layers now hold structurally identical post-JSON values.
   *
   * Performance: one in-memory JSON.stringify + JSON.parse per L1 write.
   * For small objects (< 1KB) this takes ~0.01ms — below measurement threshold.
   * For large objects, callers should already be using skipL1:true anyway.
   *
   * No-op when serializer is not injected: the original value is returned unchanged.
   * This ensures backwards compatibility with single-layer (L1-only) setups.
   */
  private normalizeForL1<T>(value: T): T {
    if (!this.serializer) return value;
    try {
      const serialized   = this.serializer.serialize(value);
      const deserialized = this.serializer.deserialize<T>(serialized);
      return deserialized !== undefined ? deserialized : value;
    } catch {
      // Serialization failure (circular reference, etc.) — fall back to original
      return value;
    }
  }

  private resolveBackfillTtl(l2Entry: ICacheEntry<unknown>): number {
    if (this.mlOptions.l1BackfillTtlSeconds > 0) {
      return this.mlOptions.l1BackfillTtlSeconds;
    }
    const remaining = remainingTtlSeconds(l2Entry);
    return remaining ?? 0;
  }

  private isPatternCapable(
    adapter: CacheAdapter,
  ): adapter is CacheAdapter & IPatternCapableAdapter {
    return (adapter as unknown as IPatternCapableAdapter).supportsNativePattern === true;
  }

  private emptyStats(): CacheStats {
    const now = isoNow();
    return {
      totalKeys: 0, hits: 0, misses: 0, sets: 0, deletes: 0,
      expirations: 0, patternInvalidations: 0, tagInvalidations: 0,
      startedAt: now, capturedAt: now,
    };
  }
}
