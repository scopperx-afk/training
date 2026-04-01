import {
  Injectable,
  Inject,
  Optional,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { CacheAdapter }                          from './cache.adapter';
import { MultiLayerCacheAdapter }                from './multi-layer-cache.adapter';
import { ICacheEntry, IPatternCapableAdapter }   from './cache.interface';
import {
  CacheKey,
  CacheTag,
  TtlSeconds,
  CacheSetOptions,
  CacheGetResult,
  CacheStats,
  CacheHealthSnapshot,
  CacheModuleOptions,
  CacheErrorContext,
  CacheHooks,
} from './cache.types';
import {
  CACHE_MODULE_OPTIONS,
  CACHE_LOGGER_TOKEN,
  CACHE_EVENTS_TOKEN,
  SYSTEM_TAGS,
} from './cache.constants';
import { normalizeCacheOptions, isoNow } from './cache.utils';
import { CacheMetricsService }                   from './cache.metrics';
import { CacheStampedeGuard, CacheStampedeTimeoutError } from './cache.stampede';
import { CacheDistributedInvalidationService }    from './cache-distributed-invalidation.service';

// ─── Optional integration interfaces ─────────────────────────────────────────

interface ILogger {
  info(message: string,  metadata?: Record<string, unknown>): void;
  warn(message: string,  metadata?: Record<string, unknown>): void;
  error(message: string, error?: unknown, metadata?: Record<string, unknown>): void;
  debug(message: string, metadata?: Record<string, unknown>): void;
  child(context: string): ILogger;
}

interface IEventPublisher {
  publish(event: {
    eventId:        string;
    eventName:      string & Record<never, never>;
    occurredAt:     string;
    source:         string;
    version:        number;
    payload:        unknown;
    correlationId?: string;
    requestId?:     string;
    actorId?:       string;
  }): Promise<void>;
}

/**
 * CacheService
 *
 * The stable, public-facing API that all domain modules depend on.
 * This class NEVER changes regardless of which adapter is active underneath.
 *
 * Key responsibilities:
 *   1. Delegate all read/write operations to the injected CacheAdapter.
 *   2. Stampede protection — deduplicate concurrent getOrSet factory calls per key.
 *   3. Record fine-grained metrics via CacheMetricsService (always active).
 *   4. Broadcast cross-pod L1 invalidations via CacheDistributedInvalidationService.
 *   5. Optionally log lifecycle events via an injected ILogger.
 *   6. Optionally publish events via an injected IEventPublisher.
 *   7. Safe-mode — swallow adapter errors and fall back gracefully.
 *   8. Run module-level CacheHooks around every operation (never throws).
 */
@Injectable()
export class CacheService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly options: CacheModuleOptions;
  private readonly logger:  ILogger | null;
  private readonly hooks:   CacheHooks;

  constructor(
    private readonly adapter: CacheAdapter,

    @Optional()
    @Inject(CACHE_MODULE_OPTIONS)
    options: CacheModuleOptions = {},

    @Optional()
    @Inject(CACHE_LOGGER_TOKEN)
    logger: ILogger | null = null,

    @Optional()
    @Inject(CACHE_EVENTS_TOKEN)
    private readonly events: IEventPublisher | null = null,

    @Optional()
    private readonly metrics: CacheMetricsService | null = null,

    @Optional()
    private readonly distributedInvalidation: CacheDistributedInvalidationService | null = null,

    // Injected by NestJS DI — same singleton instance across the process.
    // NEVER use `new CacheStampedeGuard()` here: that creates an isolated
    // instance whose in-flight map is not shared, breaking stampede protection.
    private readonly stampedeGuard: CacheStampedeGuard,
  ) {
    this.options = options;
    this.logger  = logger ? logger.child('CacheService') : null;
    this.hooks   = options.hooks ?? {};
  }

  // ─── Lifecycle ────────────────────────────────────────────────────────────────

  async onApplicationBootstrap(): Promise<void> {
    await this.adapter.onInit?.();
    this.logger?.debug('CacheService initialised', { adapter: this.adapter.adapterName });
  }

  async onApplicationShutdown(): Promise<void> {
    this.logger?.debug('CacheService shutting down', { adapter: this.adapter.adapterName });
    await this.adapter.onDestroy?.();
    this.stampedeGuard.clear();
  }

  // ─── Core Read / Write ────────────────────────────────────────────────────────

  /**
   * get<T>(key)
   *
   * Returns the cached value, or undefined on miss / expiry / adapter error.
   */
  async get<T>(key: CacheKey): Promise<T | undefined> {
    this.assertKey(key);
    const start = Date.now();
    try {
      const entry = await this.adapter.get<T>(key);

      if (entry) {
        const hit = true;
        this.logger?.debug('Cache hit', { key });
        this.metrics?.recordHit(key);
        this.metrics?.recordGetDuration(Date.now() - start, hit);
        await this.invokeHook('onHit', key, entry as ICacheEntry);
        return entry.value;
      }

      this.logger?.debug('Cache miss', { key });
      this.metrics?.recordMiss(key);
      this.metrics?.recordGetDuration(Date.now() - start, false);
      await this.invokeHook('onMiss', key);
      return undefined;

    } catch (error) {
      this.metrics?.recordError('get');
      return this.handleError('get', error, undefined, key);
    }
  }

  /**
   * getWithMeta<T>(key)
   *
   * Returns a discriminated union with the full entry envelope.
   * Use this when TTL, tags, layer, or metadata from the stored entry are needed.
   */
  async getWithMeta<T>(key: CacheKey): Promise<CacheGetResult<T>> {
    try {
      const entry = await this.adapter.get<T>(key);

      if (entry) {
        this.metrics?.recordHit(key);
        await this.invokeHook('onHit', key, entry as ICacheEntry);
        return { hit: true, value: entry.value, entry };
      }

      this.metrics?.recordMiss(key);
      await this.invokeHook('onMiss', key);
      return { hit: false, value: undefined, entry: undefined };

    } catch (error) {
      this.metrics?.recordError('get');
      this.handleError('get', error, undefined, key);
      return { hit: false, value: undefined, entry: undefined };
    }
  }

  /**
   * set<T>(key, value, options?)
   *
   * Stores a value in the cache. The stored entry is immediately immutable.
   * Callers MUST NOT mutate the value after calling set() — clone if needed.
   */
  async set<T>(key: CacheKey, value: T, options?: CacheSetOptions): Promise<ICacheEntry<T>> {
    this.assertKey(key);
    const start = Date.now();
    try {
      const normalised = normalizeCacheOptions(options, {
        defaultTtlSeconds: this.options.defaultTtlSeconds,
        maxTtlSeconds:     this.options.maxTtlSeconds,
      });

      const entry = await this.adapter.set<T>(key, value, normalised);

      this.logger?.debug('Cache set', { key, ttlSeconds: normalised.ttlSeconds, tags: normalised.tags });
      this.metrics?.recordSet(key);
      this.metrics?.recordSetDuration(Date.now() - start);
      await this.invokeHook('onSet', key, entry as ICacheEntry);
      return entry;

    } catch (error) {
      this.metrics?.recordError('set');
      this.handleError('set', error, undefined, key);
      throw error;
    }
  }

  /**
   * delete(key)
   *
   * Deletes a single key. Broadcasts to other pods if distributed invalidation is active.
   */
  async delete(key: CacheKey): Promise<boolean> {
    this.assertKey(key);
    try {
      const removed = await this.adapter.delete(key);

      if (removed) {
        this.logger?.debug('Cache delete', { key });
        this.metrics?.recordDelete(1);
        this.distributedInvalidation?.broadcastKeyInvalidation(key);
        await this.invokeHook('onDelete', key);
      }

      return removed;

    } catch (error) {
      this.metrics?.recordError('delete');
      return this.handleError('delete', error, false, key);
    }
  }

  /**
   * deleteMany(keys)
   *
   * Deletes multiple keys. Returns the count actually deleted.
   */
  async deleteMany(keys: CacheKey[]): Promise<number> {
    try {
      const count = await this.adapter.deleteMany(keys);

      if (count > 0) {
        this.logger?.debug('Cache deleteMany', { count, sample: keys.slice(0, 5) });
        this.metrics?.recordDelete(count);
        // Broadcast each key deletion for cross-pod L1 invalidation
        if (this.distributedInvalidation?.isEnabled()) {
          for (const key of keys) {
            this.distributedInvalidation.broadcastKeyInvalidation(key);
          }
        }
      }

      return count;

    } catch (error) {
      this.metrics?.recordError('delete');
      return this.handleError('delete', error, 0);
    }
  }

  /**
   * has(key)
   *
   * Returns true if the key exists and has not expired.
   */
  async has(key: CacheKey): Promise<boolean> {
    this.assertKey(key);
    try {
      return await this.adapter.has(key);
    } catch (error) {
      this.metrics?.recordError('has');
      return this.handleError('has', error, false, key);
    }
  }

  /**
   * clear()
   *
   * Removes ALL entries. Broadcasts clear signal to other pods.
   */
  async clear(): Promise<void> {
    try {
      await this.adapter.clear();
      this.logger?.warn('Cache cleared');
      this.distributedInvalidation?.broadcastClear();
    } catch (error) {
      this.metrics?.recordError('clear');
      this.handleError('clear', error, undefined);
    }
  }

  // ─── High-Level Patterns ──────────────────────────────────────────────────────

  /**
   * getOrSet<T>(key, factory, options?)
   *
   * Primary read-through pattern with stampede protection:
   *   1. Try cache — return immediately on hit.
   *   2. Check in-flight map — join existing Promise if stampede detected.
   *   3. Run factory() — one concurrent execution per key.
   *   4. Store result. Return to all concurrent callers.
   */
  async getOrSet<T>(
    key:     CacheKey,
    factory: () => T | Promise<T>,
    options?: CacheSetOptions,
  ): Promise<T> {
    const cached = await this.get<T>(key);
    if (cached !== undefined) return cached;

    return this.stampedeGuard.run(
      key,
      factory,
      async (value) => { await this.set(key, value, options); },
    );
  }

  /**
   * remember<T>(key, ttlSeconds, factory)
   *
   * Shorthand for getOrSet with a TTL-only option.
   */
  async remember<T>(
    key:        CacheKey,
    ttlSeconds: TtlSeconds,
    factory:    () => T | Promise<T>,
  ): Promise<T> {
    return this.getOrSet(key, factory, { ttlSeconds });
  }

  /**
   * warm<T>(key, factory, options?)
   *
   * Pre-populates a cache entry. Useful for startup warming and queue-based
   * warming jobs. All warmed entries receive the SYSTEM_TAGS.WARMED tag.
   */
  async warm<T>(
    key:     CacheKey,
    factory: () => T | Promise<T>,
    options?: CacheSetOptions,
  ): Promise<T> {
    this.logger?.debug('Cache warm started', { key });

    const value = await factory();

    await this.set(key, value, {
      ...options,
      tags: [
        ...(options?.tags ?? []),
        SYSTEM_TAGS.WARMED as unknown as CacheTag,
      ],
    });

    await this.invokeHook('onWarm', key);
    this.logger?.info('Cache warm complete', { key });
    return value;
  }

  // ─── Invalidation ─────────────────────────────────────────────────────────────

  /**
   * invalidateByPattern(pattern)
   *
   * Deletes all keys matching the glob pattern.
   * Broadcasts to other pods for cross-cluster L1 invalidation.
   */
  async invalidateByPattern(pattern: string): Promise<number> {
    const start = Date.now();
    try {
      const count = this.isPatternCapable(this.adapter)
        ? await this.adapter.nativeDeleteByPattern(pattern)
        : await this.adapter.deleteByPattern(pattern);

      this.logger?.info('Cache invalidateByPattern', { pattern, count });
      this.metrics?.recordPatternInvalidation(pattern, count);
      this.metrics?.recordInvalidationDuration(Date.now() - start, 'pattern');
      this.distributedInvalidation?.broadcastPatternInvalidation(pattern);
      await this.invokeHook('onPatternInvalidate', pattern, count);

      return count;

    } catch (error) {
      this.metrics?.recordError('invalidate');
      return this.handleError('invalidate', error, 0);
    }
  }

  /**
   * invalidateByTag(tag)
   *
   * Deletes all entries tagged with the given tag.
   * Broadcasts to other pods for cross-cluster L1 invalidation.
   */
  async invalidateByTag(tag: CacheTag): Promise<number> {
    const start = Date.now();
    try {
      const count = await this.adapter.deleteByTag(tag);

      this.logger?.info('Cache invalidateByTag', { tag, count });
      this.metrics?.recordTagInvalidation(tag, count);
      this.metrics?.recordInvalidationDuration(Date.now() - start, 'tag');
      this.distributedInvalidation?.broadcastTagInvalidation(tag);
      await this.invokeHook('onTagInvalidate', tag, count);

      return count;

    } catch (error) {
      this.metrics?.recordError('invalidate');
      return this.handleError('invalidate', error, 0);
    }
  }

  // ─── Diagnostics ──────────────────────────────────────────────────────────────

  async getStats(): Promise<CacheStats> {
    try {
      return await this.adapter.getStats();
    } catch (error) {
      this.handleError('get', error, undefined);
      return this.emptyStats();
    }
  }

  /**
   * getHealthSnapshot()
   *
   * Full health snapshot with per-layer stats, circuit breaker state,
   * and in-process metrics. Suitable for Kubernetes health checks and
   * admin dashboards.
   */
  async getHealthSnapshot(): Promise<CacheHealthSnapshot> {
    try {
      const stats = await this.getStats();

      const snapshot: CacheHealthSnapshot = {
        status:      'healthy',
        adapterName: this.adapter.adapterName,
        capturedAt:  isoNow(),
        stats,
      };

      if (this.adapter instanceof MultiLayerCacheAdapter) {
        const layerStats = await this.adapter.getLayerStats();
        const circuit    = this.adapter.getCircuitBreakerSnapshot();

        snapshot.layers = {
          L1: layerStats.L1,
          L2: layerStats.L2 ?? undefined,
        };
        snapshot.circuitBreaker = circuit;

        // Reflect degraded state in health status when circuit is OPEN
        if (circuit.state === 'OPEN') {
          snapshot.status = 'degraded';
        }
      }

      // Attach in-process metrics snapshot when available
      if (this.metrics) {
        snapshot.metrics = this.metrics.snapshot();
        // Update gauges on every health check
        this.metrics.publishGauges(stats);
      }

      return snapshot;

    } catch {
      return {
        status:      'unavailable',
        adapterName: this.adapter.adapterName,
        capturedAt:  isoNow(),
        stats:       this.emptyStats(),
      };
    }
  }

  async keys(): Promise<CacheKey[]> {
    try {
      return await this.adapter.keys();
    } catch (error) {
      this.handleError('get', error, undefined);
      return [];
    }
  }

  // ─── Hooks ────────────────────────────────────────────────────────────────────

  private async invokeHook(hookName: 'onHit' | 'onSet', key: CacheKey, entry: ICacheEntry): Promise<void>;
  private async invokeHook(hookName: 'onMiss' | 'onDelete' | 'onWarm', key: CacheKey): Promise<void>;
  private async invokeHook(hookName: 'onPatternInvalidate', pattern: string, count: number): Promise<void>;
  private async invokeHook(hookName: 'onTagInvalidate', tag: CacheTag, count: number): Promise<void>;
  private async invokeHook(hookName: keyof CacheHooks, ...args: unknown[]): Promise<void> {
    const hook = this.hooks[hookName];
    if (!hook) return;
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (hook as (...a: any[]) => void | Promise<void>)(...args);
    } catch {
      // Hook errors must never affect cache operations
    }
  }

  // ─── Error Handling ───────────────────────────────────────────────────────────

  private handleError<F>(
    operation: CacheErrorContext['operation'],
    error:     unknown,
    fallback:  F,
    key?:      CacheKey,
  ): F {
    const ctx: CacheErrorContext = { operation, key, error, occurredAt: isoNow() };
    this.logger?.error('Cache adapter error', error, { operation, key });
    this.options.onError?.(ctx);
    if (this.options.safeMode === false) throw error;
    return fallback;
  }

  // ─── Type narrowing ───────────────────────────────────────────────────────────

  private isPatternCapable(
    adapter: CacheAdapter,
  ): adapter is CacheAdapter & IPatternCapableAdapter {
    return (adapter as unknown as IPatternCapableAdapter).supportsNativePattern === true;
  }

  // ─── Internal helpers ─────────────────────────────────────────────────────────

  /**
   * assertKey(key)
   *
   * Lightweight guard that runs in ALL environments including production.
   * Catches the two most common misuse bugs:
   *   1. Empty string key (from a misconfigured keyBuilder).
   *   2. Undefined/null key (from a runtime null-dereference in the caller).
   *
   * Why not use validateCacheKey()? That function gates the byte-length check
   * behind process.env.NODE_ENV !== 'production' for performance. This guard
   * is intentionally minimal — just the zero-cost empty-string check — so it
   * runs everywhere without affecting hot-path latency.
   */
  private assertKey(key: CacheKey): void {
    if (!key || (key as string).length === 0) {
      throw new Error(
        `[CacheService] Cache key must not be empty. ` +
        `Check your keyBuilder — it returned an empty string.`,
      );
    }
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
