import { Injectable, Optional } from '@nestjs/common';
import { CacheKey, CacheSetOptions } from './cache.types';
import { STAMPEDE_TIMEOUT_MS }       from './cache.constants';
import { CacheMetricsService }        from './cache.metrics';

// ─── Stampede Guard ───────────────────────────────────────────────────────────
@Injectable()
export class CacheStampedeGuard {
  /**
   * Registry of in-flight factory Promises, keyed by CacheKey.
   *
   * Invariant: a key is in this map if and only if a factory is currently
   * running (or timed out but not yet settled) for that key.
   */
  private readonly inflight = new Map<CacheKey, Promise<unknown>>();

  constructor(
    @Optional()
    private readonly metrics: CacheMetricsService | null = null,
  ) {}

  // ─── Public API ───────────────────────────────────────────────────────────────

  /**
   * run<T>(key, factory, onSuccess?)
   *
   * Executes `factory` for `key` with stampede protection.
   *
   * @param key       - The cache key being populated.
   * @param factory   - Async function that produces the value (e.g. DB query).
   * @param onSuccess - Called with the produced value once factory resolves.
   *                    Use this to write the result back to the cache.
   *                    Failures in onSuccess are swallowed — callers still
   *                    receive the correct value.
   * @param timeoutMs - Per-factory timeout override (default: STAMPEDE_TIMEOUT_MS).
   *
   * @returns The value produced by factory() (or already in-flight).
   * @throws  If factory() throws or times out.
   */
  async run<T>(
    key:        CacheKey,
    factory:    () => T | Promise<T>,
    onSuccess?: (value: T) => Promise<void>,
    timeoutMs?: number,
  ): Promise<T> {
    // ── Join in-flight Promise if one exists ──────────────────────────────────
    const existing = this.inflight.get(key) as Promise<T> | undefined;
    if (existing) {
      this.metrics?.recordStampedeDedup(key);
      return existing;
    }

    // ── Register new in-flight Promise BEFORE awaiting ─────────────────────────
    // Critical: set the entry synchronously so any concurrent caller that
    // arrives AFTER this line (but before await resolves) finds it in the map.
    const promise = this.executeFactory<T>(key, factory, onSuccess, timeoutMs);
    this.inflight.set(key, promise as Promise<unknown>);

    try {
      return await promise;
    } finally {
      // Always remove — whether factory succeeds, throws, or times out.
      // This ensures the next caller after settlement always runs a fresh factory.
      this.inflight.delete(key);
    }
  }

  /**
   * isInflight(key)
   *
   * Returns true if a factory is currently running for this key.
   * Useful for diagnostics and health checks.
   */
  isInflight(key: CacheKey): boolean {
    return this.inflight.has(key);
  }

  /**
   * inflightCount()
   *
   * Returns the number of keys currently being populated by an in-flight factory.
   * A high value under sustained load may indicate slow factories or DB bottlenecks.
   */
  inflightCount(): number {
    return this.inflight.size;
  }

  clear(): void {
    this.inflight.clear();
  }

  // ─── Private ──────────────────────────────────────────────────────────────────

  private async executeFactory<T>(
    key:        CacheKey,
    factory:    () => T | Promise<T>,
    onSuccess?: (value: T) => Promise<void>,
    timeoutMs   = STAMPEDE_TIMEOUT_MS,
  ): Promise<T> {
    const start = Date.now();
    let   timedOut = false;

    // ── Execute factory with timeout ───────────────────────────────────────────
    const value = await new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        timedOut = true;
        reject(
          new CacheStampedeTimeoutError(key, timeoutMs),
        );
      }, timeoutMs);

      Promise.resolve()
        .then(() => factory())
        .then((v) => { clearTimeout(timer); resolve(v); })
        .catch((e) => { clearTimeout(timer); reject(e); });
    });

    this.metrics?.recordFactoryDuration(Date.now() - start, true);

    // ── Write-back: store the result in the cache ──────────────────────────────
    if (onSuccess) {
      try {
        await onSuccess(value);
      } catch {
        // Write-back failure is non-fatal — callers still receive the correct value.
        // The cache simply doesn't get populated this time; the next caller retries.
      }
    }

    return value;
  }
}

// ─── Error ────────────────────────────────────────────────────────────────────

export class CacheStampedeTimeoutError extends Error {
  constructor(
    public readonly key:       CacheKey,
    public readonly timeoutMs: number,
  ) {
    super(
      `[CacheStampedeGuard] Factory timed out after ${timeoutMs}ms for key "${key}". ` +
      `In-flight entry removed — next caller will retry.`,
    );
    this.name = 'CacheStampedeTimeoutError';
  }
}
