import { Injectable } from '@nestjs/common';
import { IEventMiddleware, PublishedEvent } from './events.types';

// ─── Store contract ───────────────────────────────────────────────────────────

export interface IDeduplicationStore {
  isDuplicate(eventId: string): boolean | Promise<boolean>;
  forget(eventId: string): void | Promise<void>;
  destroy?(): void | Promise<void>;
}

// ─── In-process LRU store ─────────────────────────────────────────────────────

export interface LruStoreOptions {
  /** Max entries to remember (default: 10_000) */
  maxSize?: number;
  /** TTL per entry in ms (default: 300_000 = 5 min) */
  ttlMs?: number;
  /**
   * Cleanup sweep interval in ms (default: 60_000 = 1 min).
   * Set to 0 to disable automatic sweeps (call cleanup() manually).
   */
  cleanupIntervalMs?: number;
}

export class InProcessDeduplicationStore implements IDeduplicationStore {
  private readonly cache = new Map<string, number>(); // eventId → expiresAt ms
  private readonly maxSize: number;
  private readonly ttlMs:   number;
  private cleanupTimer:     NodeJS.Timeout | null = null;

  constructor(options: LruStoreOptions = {}) {
    this.maxSize = options.maxSize ?? 10_000;
    this.ttlMs   = options.ttlMs   ?? 300_000;

    const intervalMs = options.cleanupIntervalMs ?? 60_000;
    if (intervalMs > 0) {
      this.cleanupTimer = setInterval(() => this.cleanup(), intervalMs);
      this.cleanupTimer.unref?.();
    }
  }

  isDuplicate(eventId: string): boolean {
    const expiresAt = this.cache.get(eventId);

    if (expiresAt !== undefined) {
      if (Date.now() < expiresAt) return true;  // seen and valid
      this.cache.delete(eventId);               // expired — treat as new
    }

    // LRU eviction when at capacity
    if (this.cache.size >= this.maxSize) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }

    this.cache.set(eventId, Date.now() + this.ttlMs);
    return false;
  }

  forget(eventId: string): void {
    this.cache.delete(eventId);
  }

  /** Full O(n) sweep — runs on the cleanup interval. */
  cleanup(): void {
    const now = Date.now();
    for (const [id, exp] of this.cache.entries()) {
      if (now >= exp) this.cache.delete(id);
    }
  }

  /** Stops the cleanup timer. Call during graceful shutdown or in tests. */
  destroy(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }

  size(): number { return this.cache.size; }
}

// ─── Middleware ───────────────────────────────────────────────────────────────

export interface DeduplicationMiddlewareOptions extends LruStoreOptions {
  store?:       IDeduplicationStore;
  onDuplicate?: (event: PublishedEvent) => void;
}

@Injectable()
export class DeduplicationMiddleware implements IEventMiddleware {
  readonly store: IDeduplicationStore;
  private readonly onDuplicate?: (event: PublishedEvent) => void;

  constructor(options: DeduplicationMiddlewareOptions = {}) {
    this.store       = options.store ?? new InProcessDeduplicationStore(options);
    this.onDuplicate = options.onDuplicate;
  }

  async before(event: PublishedEvent): Promise<boolean> {
    const duplicate = await this.store.isDuplicate(event.eventId);
    if (duplicate) {
      try { this.onDuplicate?.(event); } catch { /* never crash */ }
      return false;
    }
    return true;
  }
}

// ─── Redis store ──────────────────────────────────────────────────────────────

/**
 * RedisDeduplicationStore
 *
 * Multi-node deduplication via Redis SET NX PX (atomic — no TOCTOU race).
 * Install: npm install ioredis
 */
export class RedisDeduplicationStore implements IDeduplicationStore {
  private readonly ttlMs: number;

  constructor(
    private readonly redis: {
      set(
        key: string, value: string,
        expiryMode: 'PX', time: number,
        setMode: 'NX',
      ): Promise<'OK' | null>;
      del(key: string): Promise<number>;
    },
    options: { ttlMs?: number } = {},
  ) {
    this.ttlMs = options.ttlMs ?? 300_000;
  }

  async isDuplicate(eventId: string): Promise<boolean> {
    const result = await this.redis.set(
      `events:dedup:${eventId}`, '1', 'PX', this.ttlMs, 'NX',
    );
    return result === null; // null → key existed → duplicate
  }

  async forget(eventId: string): Promise<void> {
    await this.redis.del(`events:dedup:${eventId}`);
  }

  destroy(): void { /* Redis TTL handles its own cleanup */ }
}
