import { Injectable, Inject, Optional }   from '@nestjs/common';
import { CacheAdapter }                    from '../../cache/cache.adapter';
import { BaseCacheEntry }                  from '../../cache/base-cache-entry';
import {
  ICacheEntry,
  IPatternCapableAdapter,
  IRemainingTtlAdapter,
} from '../../cache/cache.interface';
import { CacheKey, CacheTag, CacheSetOptions, CacheStats } from '../../cache/cache.types';
import { CACHE_MODULE_OPTIONS }            from '../../cache/cache.constants';
import { CacheModuleOptions }              from '../../cache/cache.types';
import { normalizeCacheOptions, isoNow }   from '../../cache/cache.utils';
import { IoRedisAdapter }                  from '../adapters/ioredis.adapter';
import { RedisAdapter }                    from '../adapters/redis.adapter';
import { REDIS_MODULE_OPTIONS, REDIS_LOGGER_TOKEN } from '../redis.tokens';
import { RedisModuleOptions }              from '../redis.types';
import { IRedisLogger }                    from '../redis.interface';
import {
  buildTagKey,
  globToRedisPattern,
  matchesGlob,
  pttlToMs,
  safeJsonStringify,
  safeJsonParse,
} from '../redis.utils';
import { LUA_SET_WITH_TAGS, LUA_DELETE_BY_TAG } from '../redis.constants';

@Injectable()
export class RedisCacheAdapter
  extends CacheAdapter
  implements IPatternCapableAdapter, IRemainingTtlAdapter
{
  readonly adapterName           = 'RedisCacheAdapter';
  readonly supportsNativePattern = true as const;

  private readonly prefix:       string;
  private readonly cacheOptions: CacheModuleOptions;

  private hits                 = 0;
  private misses               = 0;
  private sets                 = 0;
  private deletes              = 0;
  private expirations          = 0;
  private patternInvalidations = 0;
  private tagInvalidations     = 0;
  private readonly startedAt   = isoNow();

  constructor(
    private readonly redisAdapter: RedisAdapter,

    @Optional() @Inject(REDIS_MODULE_OPTIONS)
    redisOptions: RedisModuleOptions | null = null,

    @Optional() @Inject(CACHE_MODULE_OPTIONS)
    cacheOptions: CacheModuleOptions = {},

    @Optional() @Inject(REDIS_LOGGER_TOKEN)
    private readonly logger: IRedisLogger | null = null,
  ) {
    super();
    this.prefix       = redisOptions?.keyPrefix ?? '';
    this.cacheOptions = cacheOptions;
  }

  async onInit(): Promise<void> {
    this.logger?.debug('RedisCacheAdapter ready', { prefix: this.prefix });
  }

  // ─── get ─────────────────────────────────────────────────────────────────

  async get<T>(key: CacheKey): Promise<ICacheEntry<T> | undefined> {
    try {
      const raw = await this.redisAdapter.get(this.fk(key));
      if (raw === null) { this.misses++; return undefined; }

      const entry = safeJsonParse<ICacheEntry<T>>(raw);
      if (!entry) {
        this.logger?.warn('RedisCacheAdapter: corrupted entry', { key });
        this.misses++;
        return undefined;
      }

      this.hits++;
      return { ...entry, layer: 'L2' } as ICacheEntry<T>;
    } catch (err) {
      this.logger?.error('RedisCacheAdapter.get failed', err, { key });
      this.misses++;
      return undefined;
    }
  }

  // ─── set ─────────────────────────────────────────────────────────────────

  async set<T>(key: CacheKey, value: T, options?: CacheSetOptions): Promise<ICacheEntry<T>> {
    const norm = normalizeCacheOptions(options, {
      defaultTtlSeconds: this.cacheOptions.defaultTtlSeconds,
      maxTtlSeconds:     this.cacheOptions.maxTtlSeconds,
    });

    const entry = new BaseCacheEntry<T>({
      key, value,
      ttlSeconds: norm.ttlSeconds,
      tags:       norm.tags,
      metadata:   norm.metadata,
      layer:      'L2',
    });

    try {
      const raw     = safeJsonStringify(entry.toJSON());
      const ttl     = norm.ttlSeconds ?? 0;
      const tags    = norm.tags ?? [];
      const fullKey = this.fk(key);

      if (tags.length > 0) {
        const tagKeys = tags.map((t) => this.ftk(t));
        const numkeys = 1 + tagKeys.length;

        await this.evalCached(
          LUA_SET_WITH_TAGS,
          numkeys,
          fullKey, ...tagKeys,
          raw, String(ttl), key, '0',
        );
      } else {
        if (ttl > 0) {
          await this.redisAdapter.set(fullKey, raw, { ttlSeconds: ttl });
        } else {
          await this.redisAdapter.set(fullKey, raw);
        }
      }

      this.sets++;
      return entry;
    } catch (err) {
      this.logger?.error('RedisCacheAdapter.set failed', err, { key });
      throw err;
    }
  }

  // ─── delete ───────────────────────────────────────────────────────────────

  async delete(key: CacheKey): Promise<boolean> {
    try {
      const fullKey = this.fk(key);
      const raw     = await this.redisAdapter.get(fullKey);
      if (raw === null) return false;

      const entry = safeJsonParse<ICacheEntry>(raw);
      if (entry?.tags && entry.tags.length > 0) {
        const cmds: Array<[string, ...string[]]> = [
          ...entry.tags.map((tag) => ['SREM', this.ftk(tag as CacheTag), key] as [string, ...string[]]),
          ['DEL', fullKey],
        ];
        await this.redisAdapter.pipeline(cmds);
      } else {
        await this.redisAdapter.del(fullKey);
      }
      this.deletes++;
      return true;
    } catch (err) {
      this.logger?.error('RedisCacheAdapter.delete failed', err, { key });
      return false;
    }
  }

  async deleteMany(keys: CacheKey[]): Promise<number> {
    if (keys.length === 0) return 0;
    try {
      const count = await this.redisAdapter.del(...keys.map((k) => this.fk(k)));
      this.deletes += count;
      return count;
    } catch (err) {
      this.logger?.error('RedisCacheAdapter.deleteMany failed', err);
      return 0;
    }
  }

  async has(key: CacheKey): Promise<boolean> {
    try { return (await this.redisAdapter.exists(this.fk(key))) > 0; } catch { return false; }
  }

  async clear(): Promise<void> {
    try {
      const keys = await this.redisAdapter.scanMatch(`${this.prefix}*`);
      if (keys.length > 0) await this.redisAdapter.del(...keys);
    } catch (err) {
      this.logger?.error('RedisCacheAdapter.clear failed', err);
    }
  }

  // ─── IPatternCapableAdapter ───────────────────────────────────────────────

  async deleteByPattern(pattern: string): Promise<number> {
    return this.nativeDeleteByPattern(pattern);
  }

  async nativeDeleteByPattern(pattern: string): Promise<number> {
    try {
      const scanPattern = globToRedisPattern(pattern, this.prefix);
      const allKeys     = await this.redisAdapter.scanMatch(scanPattern);

      const matched = allKeys
        .map((k) => k.slice(this.prefix.length) as CacheKey)
        .filter((k) => matchesGlob(k, pattern));

      if (matched.length === 0) return 0;

      const count = await this.redisAdapter.del(...matched.map((k) => this.fk(k)));
      this.patternInvalidations++;
      this.deletes += count;
      return count;
    } catch (err) {
      this.logger?.error('RedisCacheAdapter.nativeDeleteByPattern failed', err, { pattern });
      return 0;
    }
  }

  // ─── Tag invalidation ─────────────────────────────────────────────────────

  async deleteByTag(tag: CacheTag): Promise<number> {
    try {
      const count = await this.evalCached(LUA_DELETE_BY_TAG, 1, this.ftk(tag), this.prefix) as number;
      this.tagInvalidations++;
      this.deletes += count;
      return count;
    } catch (err) {
      this.logger?.error('RedisCacheAdapter.deleteByTag failed', err, { tag });
      return 0;
    }
  }

  // ─── IRemainingTtlAdapter ─────────────────────────────────────────────────

  async getRemainingTtlMs(key: CacheKey): Promise<number | undefined> {
    try { return pttlToMs(await this.redisAdapter.pttl(this.fk(key))); } catch { return undefined; }
  }

  // ─── Keys / Stats ─────────────────────────────────────────────────────────

  async keys(): Promise<CacheKey[]> {
    try {
      const all = await this.redisAdapter.scanMatch(`${this.prefix}*`);
      return all
        .filter((k) => !k.includes('__tag__'))
        .map((k) => k.slice(this.prefix.length) as CacheKey);
    } catch { return []; }
  }

  async getStats(): Promise<CacheStats> {
    let totalKeys = 0;
    try { totalKeys = (await this.keys()).length; } catch { /* ignore */ }
    return {
      totalKeys, hits: this.hits, misses: this.misses, sets: this.sets,
      deletes: this.deletes, expirations: this.expirations,
      patternInvalidations: this.patternInvalidations,
      tagInvalidations: this.tagInvalidations,
      startedAt: this.startedAt, capturedAt: isoNow(),
    };
  }

  // ─── Private ──────────────────────────────────────────────────────────────

  private fk(key: CacheKey):  string { return `${this.prefix}${key}`; }
  private ftk(tag: CacheTag): string { return buildTagKey(this.prefix, tag); }

  /** FIX #3: Route through IoRedisAdapter.evalCached when available */
  private async evalCached(script: string, numkeys: number, ...args: string[]): Promise<unknown> {
    if (this.redisAdapter instanceof IoRedisAdapter) {
      return (this.redisAdapter as IoRedisAdapter).evalCached(script, numkeys, ...args);
    }
    return this.redisAdapter.eval(script, numkeys, ...args);
  }
}
