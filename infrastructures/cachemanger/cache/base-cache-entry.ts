import { ICacheEntry, ICacheEntryInit } from './cache.interface';
import { CacheKey, CacheTag, TtlSeconds, CacheEntryMetadata } from './cache.types';
import { computeExpiresAt, isoNow } from './cache.utils';

export class BaseCacheEntry<T = unknown> implements ICacheEntry<T> {
  readonly key:        CacheKey;
  readonly value:      T;
  readonly createdAt:  string;
  readonly expiresAt?: string;
  readonly ttlSeconds?: TtlSeconds;
  readonly tags?:      ReadonlyArray<CacheTag>;
  readonly metadata?:  CacheEntryMetadata;
  readonly layer?:     'L1' | 'L2';

  constructor(init: ICacheEntryInit<T> & { layer?: 'L1' | 'L2' }) {
    const now = init.createdAt ?? isoNow();

    this.key        = init.key;
    this.value      = init.value;
    this.createdAt  = now;
    this.ttlSeconds = init.ttlSeconds && init.ttlSeconds > 0 ? init.ttlSeconds : undefined;
    this.expiresAt  = computeExpiresAt(this.ttlSeconds, new Date(now));
    this.tags       = init.tags && init.tags.length > 0
      ? Object.freeze([...init.tags])
      : undefined;
    this.metadata   = init.metadata
      ? Object.freeze({ ...init.metadata })
      : undefined;
    this.layer      = init.layer;

    Object.freeze(this);
  }

  /**
   * Returns a plain serialisable representation — safe for JSON.stringify,
   * Redis storage, and outbox persistence.
   */
  toJSON(): ICacheEntry<T> {
    return {
      key:        this.key,
      value:      this.value,
      createdAt:  this.createdAt,
      expiresAt:  this.expiresAt,
      ttlSeconds: this.ttlSeconds,
      tags:       this.tags,
      metadata:   this.metadata,
      layer:      this.layer,
    };
  }

  toString(): string {
    return `[CacheEntry key=${this.key} ttl=${this.ttlSeconds ?? '∞'}s layer=${this.layer ?? 'single'}]`;
  }
}
