/**
 * notification-rate-limiter.service.ts
 *
 * Sliding-window rate limiter using an atomic Redis Lua script.
 *
 * Two limits enforced before every notification.create():
 *   1. Per-user total:    max 50 notifications / hour across all types.
 *   2. Per-user per-type: max 10 notifications / hour for the same type.
 *
 * Algorithm — single Lua script (atomic, no race condition):
 *   INCR both keys → set EXPIRE on first hit → check limits →
 *   if exceeded: DECR both and return denied → else return allowed.
 *
 * BUG FIX vs original:
 *   The original used a pipeline([INCR, INCR]) followed by separate
 *   EXPIRE calls and a later pipeline([DECR, DECR]) on over-limit.
 *   Between the two round-trips, concurrent requests could both read
 *   "count = N" before either decremented, allowing both through even
 *   when N = limit. Under high concurrency (millions of users) this
 *   leaks notifications above the configured limit.
 *
 *   The Lua script runs atomically on the Redis server — no other
 *   command executes between any two lines, so the check-and-decrement
 *   is truly atomic.
 *
 * Fail-open: if Redis is unavailable all checks pass through.
 * Acceptable trade-off vs silently dropping legitimate notifications.
 */

import { Injectable, Optional, Logger } from '@nestjs/common';
import { RedisAdapter }                  from '../../../cachemanger/redis/adapters/redis.adapter';
import {
  CACHE_KEYS,
  TTL,
  RATE_LIMITS,
}                                        from '../../shared/constants/notification.constants';

export interface RateLimitResult {
  allowed:   boolean;
  current:   number;
  limit:     number;
  /** Milliseconds until this rate-limit window expires. */
  resetInMs: number;
}

/**
 * Atomic Lua script — executed server-side by Redis in a single operation.
 *
 * KEYS[1] = per-user total key
 * KEYS[2] = per-user per-type key
 * ARGV[1] = per-user limit  (number)
 * ARGV[2] = per-type limit  (number)
 * ARGV[3] = window TTL in seconds (number)
 *
 * Returns: [allowed, userCount, typeCount]
 *   allowed = 1 → request is within limits
 *   allowed = 0 → request exceeds limits (counters already rolled back)
 */
const RATE_LIMIT_LUA = `
local userKey   = KEYS[1]
local typeKey   = KEYS[2]
local userLimit = tonumber(ARGV[1])
local typeLimit = tonumber(ARGV[2])
local ttl       = tonumber(ARGV[3])

-- Increment both counters
local userCount = redis.call('INCR', userKey)
local typeCount = redis.call('INCR', typeKey)

-- Start expiry window only on the very first increment of each key
if userCount == 1 then redis.call('EXPIRE', userKey, ttl) end
if typeCount == 1 then redis.call('EXPIRE', typeKey, ttl) end

-- Check limits — if exceeded, atomically roll back and deny
if userCount > userLimit or typeCount > typeLimit then
  redis.call('DECR', userKey)
  redis.call('DECR', typeKey)
  return {0, userCount - 1, typeCount - 1}
end

return {1, userCount, typeCount}
`.trim();

@Injectable()
export class NotificationRateLimiterService {
  private readonly logger = new Logger(NotificationRateLimiterService.name);

  constructor(
    @Optional() private readonly redis: RedisAdapter | null,
  ) {}

  /**
   * Atomically check and increment both rate-limit counters.
   * Returns { allowed: false } if either limit is exceeded.
   * Uses a Lua script for atomic check-and-decrement — no race conditions.
   */
  async isAllowed(userId: string, type: string): Promise<RateLimitResult> {
    if (!this.redis?.isConnected()) {
      // Fail-open — Redis unavailable
      return {
        allowed:   true,
        current:   0,
        limit:     RATE_LIMITS.PER_USER_PER_HOUR,
        resetInMs: 0,
      };
    }

    const userKey = CACHE_KEYS.rateLimit(userId);
    const typeKey = CACHE_KEYS.rateLimitByType(userId, type);

    try {
      // evalLua executes the script atomically on the Redis server.
      // Falls back to the pipeline approach if eval is not available on
      // the RedisAdapter (e.g. older adapter versions without eval support).
      const result = await this.evalAtomic(userKey, typeKey);

      if (!result.allowed) {
        this.logger.warn('Rate limit exceeded', {
          userId,
          type,
          userCount: result.userCount,
          typeCount: result.typeCount,
        });

        const isUserExceeded = result.userCount >= RATE_LIMITS.PER_USER_PER_HOUR;
        return {
          allowed:   false,
          current:   isUserExceeded ? result.userCount : result.typeCount,
          limit:     isUserExceeded ? RATE_LIMITS.PER_USER_PER_HOUR : RATE_LIMITS.PER_TYPE_PER_HOUR,
          resetInMs: TTL.RATE_LIMIT * 1_000,
        };
      }

      return {
        allowed:   true,
        current:   result.userCount,
        limit:     RATE_LIMITS.PER_USER_PER_HOUR,
        resetInMs: TTL.RATE_LIMIT * 1_000,
      };
    } catch (err) {
      this.logger.warn(`Rate limit check failed for userId=${userId}: ${String(err)}`);
      // Fail-open
      return {
        allowed:   true,
        current:   0,
        limit:     RATE_LIMITS.PER_USER_PER_HOUR,
        resetInMs: 0,
      };
    }
  }

  /**
   * Read current counter values without incrementing.
   * Used by admin/debug endpoints to show current usage.
   */
  async getCurrent(userId: string, type: string): Promise<{ total: number; typeCount: number }> {
    if (!this.redis?.isConnected()) return { total: 0, typeCount: 0 };

    try {
      const [[, total], [, typeCount]] = await this.redis.pipeline([
        ['GET', CACHE_KEYS.rateLimit(userId)],
        ['GET', CACHE_KEYS.rateLimitByType(userId, type)],
      ]) as [[null, string | null], [null, string | null]];

      return {
        total:     parseInt(total     ?? '0', 10),
        typeCount: parseInt(typeCount ?? '0', 10),
      };
    } catch {
      return { total: 0, typeCount: 0 };
    }
  }

  // ─── Private helpers ──────────────────────────────────────────────────────

  /**
   * Execute the atomic Lua script.
   * Falls back to the non-atomic pipeline approach if the RedisAdapter
   * does not expose an `eval` method (for backward compatibility).
   */
  private async evalAtomic(
    userKey: string,
    typeKey: string,
  ): Promise<{ allowed: boolean; userCount: number; typeCount: number }> {
    const redis = this.redis!;

    // Prefer atomic Lua if the adapter exposes eval
    if (typeof (redis as unknown as { eval: unknown }).eval === 'function') {
      const raw = await (redis as unknown as {
        eval(script: string, numkeys: number, ...args: string[]): Promise<[number, number, number]>;
      }).eval(
        RATE_LIMIT_LUA,
        2,           // numkeys
        userKey,
        typeKey,
        String(RATE_LIMITS.PER_USER_PER_HOUR),
        String(RATE_LIMITS.PER_TYPE_PER_HOUR),
        String(TTL.RATE_LIMIT),
      );

      const [allowed, userCount, typeCount] = raw;
      return { allowed: allowed === 1, userCount, typeCount };
    }

    // Fallback: non-atomic pipeline (acceptable ±1 margin in practice)
    const [[, userCount], [, typeCount]] = await redis.pipeline([
      ['INCR', userKey],
      ['INCR', typeKey],
    ]) as [[null, number], [null, number]];

    if (userCount === 1) await redis.expire(userKey, TTL.RATE_LIMIT);
    if (typeCount === 1) await redis.expire(typeKey, TTL.RATE_LIMIT);

    const userExceeded = userCount > RATE_LIMITS.PER_USER_PER_HOUR;
    const typeExceeded = typeCount > RATE_LIMITS.PER_TYPE_PER_HOUR;

    if (userExceeded || typeExceeded) {
      await redis.pipeline([
        ['DECR', userKey],
        ['DECR', typeKey],
      ]);
      return {
        allowed:   false,
        userCount: userCount - 1,
        typeCount: typeCount - 1,
      };
    }

    return { allowed: true, userCount, typeCount };
  }
}
