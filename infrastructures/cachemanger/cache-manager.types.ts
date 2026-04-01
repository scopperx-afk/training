import { Provider }                from '@nestjs/common';
import { RedisConnectionOptions }  from './redis/redis.types';

// ─── Write Strategy ───────────────────────────────────────────────────────────
export type WriteStrategy = 'sync' | 'async';

// ─── Set Options ─────────────────────────────────────────────────────────────

export interface CacheManagerSetOptions {
  /**
   * TTL in seconds for L2 (Redis).
   * L1 TTL is capped at min(ttlSeconds, l1TtlSeconds).
   * @default 1800 (30 minutes)
   */
  ttlSeconds?: number;

  /**
   * Write strategy.
   * @default 'sync'
   */
  strategy?: WriteStrategy;

  /**
   * Tags for bulk invalidation.
   * Stored in L2 tag index; L1 uses in-memory tag index.
   */
  tags?: string[];

  /**
   * When true, this entry is written only to L2, not to L1.
   * Useful for large objects that shouldn't consume heap space.
   */
  skipL1?: boolean;
}

// ─── Module Options ───────────────────────────────────────────────────────────

export interface CacheManagerOptions {
  /** Redis connection options (host, port, password, db, tls, etc.). */
  redis?: {
    connection?: RedisConnectionOptions;
  };

  /**
   * Key prefix applied to all Redis keys.
   * Recommended: use service name, e.g. 'myservice:'.
   */
  keyPrefix?: string;

  /**
   * Redis Pub/Sub channel for cross-pod L1 cache invalidation.
   * @default '__cache_invalidation__'
   */
  invalidationChannel?: string;

  /**
   * L1 (in-memory) TTL in seconds.
   * Entries in L1 are always short-lived to limit stale windows.
   * @default 30
   */
  l1TtlSeconds?: number;

  /**
   * Max keys in L1 before LRU eviction kicks in.
   * @default 1000
   */
  l1MaxKeys?: number;

  /**
   * Background sweep interval for L1 proactive expiry in ms.
   * @default 60_000
   */
  sweepIntervalMs?: number;

  /**
   * Default L2 TTL applied when set() is called without ttlSeconds.
   * @default 1800
   */
  defaultL2TtlSeconds?: number;

  /** Extra providers to register inside CacheManagerModule. */
  extraProviders?: Provider[];
}

// ─── Job DTOs ─────────────────────────────────────────────────────────────────

/** Payload for BullMQ async cache-write jobs. */
export interface CacheWriteJobDto {
  key:        string;
  value:      unknown;
  ttlSeconds: number;
  tags?:      string[];
}
