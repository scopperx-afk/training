import { ICacheAdapter } from './cache.interface';
import { CacheKey, CacheTag, CacheSetOptions, CacheStats, ICacheEntry } from './cache.types';

/**
 * Bound in the module:
 *
 *   // Default — single-node / development:
 *   { provide: CacheAdapter, useClass: InMemoryCacheAdapter }
 *
 *   // Production — distributed, Redis-backed:
 *   { provide: CacheAdapter, useClass: RedisCacheAdapter }
 *
 *   // Multi-layer — L1 memory + L2 Redis:
 *   { provide: CacheAdapter, useClass: MultiLayerCacheAdapter }
 */
export abstract class CacheAdapter implements ICacheAdapter {
  abstract readonly adapterName: string;

  abstract get<T>(key: CacheKey): Promise<ICacheEntry<T> | undefined>;
  abstract set<T>(key: CacheKey, value: T, options?: CacheSetOptions): Promise<ICacheEntry<T>>;
  abstract delete(key: CacheKey): Promise<boolean>;
  abstract deleteMany(keys: CacheKey[]): Promise<number>;
  abstract has(key: CacheKey): Promise<boolean>;
  abstract clear(): Promise<void>;
  abstract deleteByPattern(pattern: string): Promise<number>;
  abstract deleteByTag(tag: CacheTag): Promise<number>;
  abstract keys(): Promise<CacheKey[]>;
  abstract getStats(): Promise<CacheStats>;

  /** Optional lifecycle hooks — override in adapters that require them. */
  onInit?():    void | Promise<void>;
  onDestroy?(): void | Promise<void>;
}
