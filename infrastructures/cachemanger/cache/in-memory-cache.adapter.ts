import { Injectable, Inject, Optional } from '@nestjs/common';
import { CacheAdapter } from './cache.adapter';
import { ICacheEntry } from './cache.interface';
import {
  CacheKey,
  CacheTag,
  CacheSetOptions,
  CacheStats,
  CacheModuleOptions,
} from './cache.types';
import {
  CACHE_MODULE_OPTIONS,
  DEFAULT_MAX_KEYS,
  DEFAULT_SWEEP_INTERVAL_MS,
} from './cache.constants';
import { BaseCacheEntry } from './base-cache-entry';
import {
  isExpired,
  isoNow,
  filterKeysByPattern,
  normalizeCacheOptions,
} from './cache.utils';

@Injectable()
export class InMemoryCacheAdapter extends CacheAdapter {
  readonly adapterName = 'InMemoryCacheAdapter';

  private readonly options: CacheModuleOptions;

  /**
   * Primary store: CacheKey → ICacheEntry.
   * Map insertion order is preserved — used for O(1) LRU eviction
   * (first entry = oldest).
   */
  private readonly store = new Map<CacheKey, ICacheEntry<unknown>>();

  /**
   * Tag index: CacheTag → Set<CacheKey>.
   * Maintained in sync with the primary store on every write/delete.
   * Enables O(tag-set-size) tag invalidation without scanning the full store.
   */
  private readonly tagIndex = new Map<CacheTag, Set<CacheKey>>();

  /** Active sweep timer handle. */
  private sweepTimer?: ReturnType<typeof setInterval>;

  // ─── Monotonic stats ─────────────────────────────────────────────────────────

  private hits                 = 0;
  private misses               = 0;
  private sets                 = 0;
  private deletes              = 0;
  private expirations          = 0;
  private patternInvalidations = 0;
  private tagInvalidations     = 0;
  private startedAt            = isoNow();

  constructor(
    @Optional()
    @Inject(CACHE_MODULE_OPTIONS)
    options: CacheModuleOptions = {},
  ) {
    super();
    this.options = options;
  }

  // ─── Lifecycle ────────────────────────────────────────────────────────────────

  onInit(): void {
    this.startedAt = isoNow();
    this.startSweep();
  }

  onDestroy(): void {
    this.stopSweep();
    this.store.clear();
    this.tagIndex.clear();
  }

  // ─── ICacheAdapter implementation ─────────────────────────────────────────────

  async get<T>(key: CacheKey): Promise<ICacheEntry<T> | undefined> {
    const entry = this.store.get(key) as ICacheEntry<T> | undefined;

    if (!entry) {
      this.misses++;
      return undefined;
    }

    // Lazy eviction: remove expired entries on access
    if (isExpired(entry)) {
      this.evict(key, entry);
      this.expirations++;
      this.misses++;
      return undefined;
    }

    // LRU promotion: re-insert at the end of the Map so this key is the
    // most-recently-used and will be the last to be evicted on capacity pressure.
    // Map preserves insertion order; eviction always takes the first (oldest) key.
    this.store.delete(key);
    this.store.set(key, entry as ICacheEntry<unknown>);

    this.hits++;
    return entry;
  }

  async set<T>(key: CacheKey, value: T, options?: CacheSetOptions): Promise<ICacheEntry<T>> {
    const normalised = normalizeCacheOptions(options, {
      defaultTtlSeconds: this.options.defaultTtlSeconds,
      maxTtlSeconds:     this.options.maxTtlSeconds,
    });

    // Clean up the previous entry's tag index entries before overwriting
    const existing = this.store.get(key);
    if (existing) {
      this.removeFromTagIndex(key, existing.tags);
    }

    // LRU eviction: if at capacity and this is a new key, evict the oldest entry
    const maxKeys = this.options.maxKeys ?? DEFAULT_MAX_KEYS;
    if (maxKeys > 0 && !this.store.has(key) && this.store.size >= maxKeys) {
      const firstKey = this.store.keys().next().value as CacheKey | undefined;
      if (firstKey !== undefined) {
        const firstEntry = this.store.get(firstKey);
        this.evict(firstKey, firstEntry);
      }
    }

    const entry = new BaseCacheEntry<T>({
      key,
      value,
      ttlSeconds: normalised.ttlSeconds,
      tags:       normalised.tags,
      metadata:   normalised.metadata,
      layer:      'L1',
    });

    this.store.set(key, entry as ICacheEntry<unknown>);
    this.addToTagIndex(key, normalised.tags);
    this.sets++;

    return entry;
  }

  async delete(key: CacheKey): Promise<boolean> {
    const entry = this.store.get(key);
    if (!entry) return false;

    this.evict(key, entry);
    this.deletes++;
    return true;
  }

  async deleteMany(keys: CacheKey[]): Promise<number> {
    let count = 0;

    for (const key of keys) {
      const entry = this.store.get(key);
      if (entry) {
        this.evict(key, entry);
        count++;
      }
    }

    this.deletes += count;
    return count;
  }

  async has(key: CacheKey): Promise<boolean> {
    const entry = this.store.get(key);
    if (!entry) return false;

    if (isExpired(entry)) {
      this.evict(key, entry);
      this.expirations++;
      return false;
    }

    return true;
  }

  async clear(): Promise<void> {
    this.store.clear();
    this.tagIndex.clear();
  }

  async deleteByPattern(pattern: string): Promise<number> {
    const allKeys = [...this.store.keys()];
    const matched = filterKeysByPattern(allKeys, pattern);

    let count = 0;
    for (const key of matched) {
      const entry = this.store.get(key);
      if (entry) {
        this.evict(key, entry);
        count++;
      }
    }

    if (count > 0) this.deletes += count;
    this.patternInvalidations++;

    return count;
  }

  async deleteByTag(tag: CacheTag): Promise<number> {
    const keys = [...(this.tagIndex.get(tag) ?? [])];
    if (keys.length === 0) return 0;

    let count = 0;

    for (const key of keys) {
      const entry = this.store.get(key);
      if (entry) {
        // Directly remove from store and clean all tag index entries for this key
        this.store.delete(key);
        this.removeFromTagIndex(key, entry.tags);
        count++;
      }
    }

    // Drain the tag index for the invalidated tag
    this.tagIndex.delete(tag);
    this.tagInvalidations++;
    this.deletes += count;

    return count;
  }

  async keys(): Promise<CacheKey[]> {
    return [...this.store.keys()];
  }

  async getStats(): Promise<CacheStats> {
    return {
      totalKeys:            this.store.size,
      hits:                 this.hits,
      misses:               this.misses,
      sets:                 this.sets,
      deletes:              this.deletes,
      expirations:          this.expirations,
      patternInvalidations: this.patternInvalidations,
      tagInvalidations:     this.tagInvalidations,
      startedAt:            this.startedAt,
      capturedAt:           isoNow(),
    };
  }

  // ─── Diagnostics (test / debug only) ─────────────────────────────────────────

  /**
   * Returns a read-only view of the tag index.
   * Useful for testing that tag registration is correct.
   */
  getTagIndexSnapshot(): ReadonlyMap<CacheTag, ReadonlySet<CacheKey>> {
    return this.tagIndex as ReadonlyMap<CacheTag, ReadonlySet<CacheKey>>;
  }

  /**
   * Returns the current store size without triggering a stat capture.
   * Used internally by MultiLayerCacheAdapter for diagnostics.
   */
  get storeSize(): number {
    return this.store.size;
  }

  // ─── Private helpers ──────────────────────────────────────────────────────────

  /**
   * evict(key, entry)
   *
   * Removes an entry from the primary store and cleans up its tag index entries.
   * Called on:
   *   - lazy expiry (read path)
   *   - explicit delete / deleteMany
   *   - LRU eviction (set path, capacity reached)
   *   - background sweep
   *
   * Does NOT increment deletes / expirations — callers handle those counters.
   */
  private evict(key: CacheKey, entry: ICacheEntry<unknown> | undefined): void {
    this.store.delete(key);
    if (entry?.tags) {
      this.removeFromTagIndex(key, entry.tags);
    }
  }

  /**
   * addToTagIndex(key, tags)
   *
   * Registers a CacheKey under each of its tags in the tag index.
   */
  private addToTagIndex(key: CacheKey, tags?: CacheTag[]): void {
    if (!tags || tags.length === 0) return;

    for (const tag of tags) {
      let keySet = this.tagIndex.get(tag);
      if (!keySet) {
        keySet = new Set();
        this.tagIndex.set(tag, keySet);
      }
      keySet.add(key);
    }
  }

  /**
   * removeFromTagIndex(key, tags)
   *
   * Removes a CacheKey from each of its tags in the tag index.
   * Deletes the tag entry entirely when its key set becomes empty.
   */
  private removeFromTagIndex(
    key:  CacheKey,
    tags: ReadonlyArray<CacheTag> | undefined,
  ): void {
    if (!tags) return;

    for (const tag of tags) {
      const keySet = this.tagIndex.get(tag);
      if (!keySet) continue;

      keySet.delete(key);

      if (keySet.size === 0) {
        this.tagIndex.delete(tag);
      }
    }
  }

  /**
   * sweep()
   *
   * Background pass that proactively evicts all expired entries.
   * Complements lazy eviction (on read) to prevent unbounded memory growth
   * in large key sets that are rarely read.
   *
   * The sweep timer is unref'd — it never prevents clean process exit.
   */
  private sweep(): void {
    for (const [key, entry] of this.store.entries()) {
      if (isExpired(entry)) {
        this.evict(key, entry);
        this.expirations++;
      }
    }
  }

  private startSweep(): void {
    const intervalMs = this.options.sweepIntervalMs ?? DEFAULT_SWEEP_INTERVAL_MS;
    if (intervalMs <= 0) return;

    this.sweepTimer = setInterval(() => this.sweep(), intervalMs);

    // Unref so the timer never prevents clean process exit
    if (this.sweepTimer.unref) {
      this.sweepTimer.unref();
    }
  }

  private stopSweep(): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = undefined;
    }
  }
}
