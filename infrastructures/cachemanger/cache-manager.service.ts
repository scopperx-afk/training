import {
  Injectable,
  Inject,
  Optional,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';

import { CacheService }                 from './cache/cache.service';
import { RedisService }                 from './redis/redis.service';
import { buildCacheKey, buildCacheTag } from './cache/cache.utils';
import { validateCacheKey }             from './cache/cache.utils';
import { CacheKey, CacheTag, CacheSetOptions } from './cache/cache.types';
import { CACHE_L1_ADAPTER }             from './cache/cache.constants';
import { CacheAdapter }                 from './cache/cache.adapter';

import { CACHE_MANAGER_OPTIONS }        from './cache-manager.tokens';
import { CACHE_WRITE_QUEUE_SERVICE }    from './cache-manager.module';
import { CACHE_WRITE_JOB }             from './cache-manager.constants';
import {
  CacheManagerOptions,
  CacheManagerSetOptions,
  CacheWriteJobDto,
} from './cache-manager.types';

/** Minimal interface for QueueService (from QueueModule) */
interface IQueueService {
  schedule(
    queueName: string,
    jobName:   string,
    payload:   unknown,
    options?:  { maxAttempts?: number; priority?: number; correlationId?: string },
  ): Promise<string>;
}

export const CACHE_WRITE_QUEUE_NAME = 'cache.write';

@Injectable()
export class CacheManagerService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly defaultL2Ttl:  number;
  private readonly l1TtlSeconds:  number;
  private readonly invalidationChannel: string;
  private readonly asyncWriteEnabled: boolean;

  constructor(
    private readonly cache: CacheService,
    private readonly redis: RedisService,

    @Optional()
    @Inject(CACHE_WRITE_QUEUE_SERVICE)
    private readonly queueService: IQueueService | null,

    @Inject(CACHE_L1_ADAPTER)
    private readonly l1Adapter: CacheAdapter,

    @Optional()
    @Inject(CACHE_MANAGER_OPTIONS)
    private readonly options: CacheManagerOptions = {},
  ) {
    this.defaultL2Ttl         = options.defaultL2TtlSeconds  ?? 1800;
    this.l1TtlSeconds         = options.l1TtlSeconds          ?? 30;
    this.invalidationChannel  = options.invalidationChannel   ?? '__cache_invalidation__';
    this.asyncWriteEnabled    = this.queueService !== null;

    if (!this.asyncWriteEnabled) {
      // Log at module initialization so operators know async writes will be sync.
      // Use process.stderr directly — LoggerService may not be wired yet.
      process.stderr.write(
        '[CacheManagerService] WARN: CACHE_WRITE_QUEUE_SERVICE is not wired. ' +
        'set() calls with strategy="async" will fall back to synchronous writes. ' +
        'Wire the token in AppModule to enable async write strategy.\n',
      );
    }
  }

  async onApplicationBootstrap(): Promise<void> {}
  async onApplicationShutdown(): Promise<void> {}

  // ─── GET ─────────────────────────────────────────────────────────────────────

  async get<T>(key: string): Promise<T | null> {
    const ck     = this.ck(key);
    const result = await this.cache.get<T>(ck);
    return result ?? null;
  }

  async getOrSet<T>(
    key:      string,
    factory:  () => T | Promise<T>,
    options?: CacheManagerSetOptions,
  ): Promise<T> {
    const ck = this.ck(key);
    return this.cache.getOrSet<T>(ck, factory, this.toCacheSetOptions(options));
  }

  // ─── SET ─────────────────────────────────────────────────────────────────────

  async set<T>(
    key:      string,
    value:    T,
    options?: CacheManagerSetOptions,
  ): Promise<void> {
    const ck       = this.ck(key);
    const strategy = options?.strategy ?? 'sync';
    const ttl      = options?.ttlSeconds ?? this.defaultL2Ttl;
    const tags     = options?.tags?.map((t) => t as CacheTag);
    // FIX CM-M1: respect skipL1 in the async path
    const skipL1   = options?.skipL1 ?? false;

    const cacheOpts: CacheSetOptions = {
      ttlSeconds: ttl,
      tags,
      skipL1,
    };

    // FIX CM-C1: if queue is not wired, fall back to sync regardless of strategy.
    // This prevents silent data loss: without the queue, an async write would
    // write L1 only (with a short TTL) and then silently skip the L2 write.
    // Falling back to sync ensures L2 is always written.
    const effectiveStrategy = (strategy === 'async' && this.asyncWriteEnabled)
      ? 'async'
      : 'sync';

    if (effectiveStrategy === 'sync') {
      await this.cache.set<T>(ck, value, cacheOpts);
      return;
    }

    // Async path: write L1 (respecting skipL1), enqueue L2 write
    if (!skipL1) {
      await this.cache.set<T>(ck, value, {
        ...cacheOpts,
        ttlSeconds: Math.min(ttl, this.l1TtlSeconds),
      });
    }

    const job: CacheWriteJobDto = { key: ck, value, ttlSeconds: ttl, tags: options?.tags };
    await this.queueService!.schedule(
      CACHE_WRITE_QUEUE_NAME,
      CACHE_WRITE_JOB,
      job,
      { maxAttempts: 3, priority: 1 },
    );
  }

  // ─── INVALIDATE ───────────────────────────────────────────────────────────────

  async invalidate(key: string): Promise<void> {
    const ck = this.ck(key);
    await this.cache.delete(ck);
  }

  async invalidateByTag(tag: string): Promise<number> {
    return this.cache.invalidateByTag(tag as CacheTag);
  }

  async invalidateByPattern(pattern: string): Promise<number> {
    return this.cache.invalidateByPattern(pattern);
  }

  async invalidateLocal(key: string): Promise<void> {
    const ck = this.ck(key);
    await this.l1Adapter.delete(ck);
  }

  // ─── EXISTS / HAS ─────────────────────────────────────────────────────────────

  async has(key: string): Promise<boolean> {
    return this.cache.has(this.ck(key));
  }

  async clear(): Promise<void> {
    await this.cache.clear();
  }

  async getHealthSnapshot() {
    return this.cache.getHealthSnapshot();
  }

  async getStats() {
    const cacheHealth = await this.cache.getHealthSnapshot();
    const redisStats  = await this.redis.getStats();
    return { cache: cacheHealth, redis: redisStats };
  }

  buildKey(...segments: (string | number)[]): string {
    return buildCacheKey(...segments);
  }

  buildTag(...segments: (string | number)[]): string {
    return buildCacheTag(...segments);
  }

  // ─── Private helpers ──────────────────────────────────────────────────────────

  private ck(key: string): CacheKey {
    // FIX CM-H1: validate at the public boundary
    validateCacheKey(key);
    return key as CacheKey;
  }

  private toCacheSetOptions(opts?: CacheManagerSetOptions): CacheSetOptions {
    return {
      ttlSeconds: opts?.ttlSeconds ?? this.defaultL2Ttl,
      tags:       opts?.tags?.map((t) => t as CacheTag),
      skipL1:     opts?.skipL1,
    };
  }
}