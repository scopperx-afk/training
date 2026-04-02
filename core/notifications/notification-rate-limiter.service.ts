/**
 * notification-rate-limiter.service.ts
 *
 * Sliding-window rate limiter using Redis INCR + EXPIRE.
 *
 * Two limits enforced before every notification is created:
 *   1. Per-user:      max 50 total notifications / hour
 *   2. Per-user+type: max 10 same-type notifications / hour
 *
 * Falls back gracefully if Redis is unavailable (allows through).
 *
 * Algorithm: INCR key → if result=1 set EXPIRE → check against limit.
 * This is atomic enough for notifications (unlike financial transactions)
 * — occasional over-counting by 1 on expiry boundary is acceptable.
 */

import { Injectable, Optional, Logger } from '@nestjs/common';
import { RedisAdapter } from '../../../cachemanger/redis/adapters/redis.adapter';
import {
  CACHE_KEYS,
  TTL,
  RATE_LIMITS,
} from '../../shared/constants/notification.constants';

export interface RateLimitResult {
  allowed:   boolean;
  current:   number;
  limit:     number;
  resetInMs: number;
}

@Injectable()
export class NotificationRateLimiterService {
  private readonly logger = new Logger(NotificationRateLimiterService.name);

  constructor(
    @Optional() private readonly redis: RedisAdapter | null,
  ) {}

  /**
   * Check and increment both rate-limit counters atomically.
   * Returns false if either limit is exceeded.
   */
  async isAllowed(
    userId: string,
    type:   string,
  ): Promise<RateLimitResult> {
    if (!this.redis?.isConnected()) {
      return { allowed: true, current: 0, limit: RATE_LIMITS.PER_USER_PER_HOUR, resetInMs: 0 };
    }

    try {
      // Use pipeline for minimal round-trips
      const userKey = CACHE_KEYS.rateLimit(userId);
      const typeKey = CACHE_KEYS.rateLimitByType(userId, type);

      const [[, userCount], [, typeCount]] = await this.redis.pipeline([
        ['INCR', userKey],
        ['INCR', typeKey],
      ]) as [[null, number], [null, number]];

      // Set expiry on first increment only (don't reset the window on each request)
      if (userCount === 1) {
        await this.redis.expire(userKey, TTL.RATE_LIMIT);
      }
      if (typeCount === 1) {
        await this.redis.expire(typeKey, TTL.RATE_LIMIT);
      }

      const userExceeded = userCount > RATE_LIMITS.PER_USER_PER_HOUR;
      const typeExceeded = typeCount > RATE_LIMITS.PER_TYPE_PER_HOUR;

      if (userExceeded || typeExceeded) {
        // Roll back the increment we just did — we won't send this notification
        await this.redis.pipeline([
          ['DECR', userKey],
          ['DECR', typeKey],
        ]);

        const limit   = userExceeded ? RATE_LIMITS.PER_USER_PER_HOUR : RATE_LIMITS.PER_TYPE_PER_HOUR;
        const current = userExceeded ? userCount : typeCount;

        this.logger.warn(`Rate limit hit for user=${userId} type=${type}`);
        return { allowed: false, current, limit, resetInMs: TTL.RATE_LIMIT * 1000 };
      }

      return {
        allowed:   true,
        current:   userCount,
        limit:     RATE_LIMITS.PER_USER_PER_HOUR,
        resetInMs: TTL.RATE_LIMIT * 1000,
      };
    } catch (err) {
      this.logger.warn(`Rate limit check failed for ${userId}: ${String(err)}`);
      return { allowed: true, current: 0, limit: RATE_LIMITS.PER_USER_PER_HOUR, resetInMs: 0 };
    }
  }

  /**
   * Peek at current counters without incrementing.
   * Used by the preferences service to show current usage to the user.
   */
  async getCurrent(userId: string, type: string): Promise<{ total: number; typeCount: number }> {
    if (!this.redis?.isConnected()) return { total: 0, typeCount: 0 };

    try {
      const [[, total], [, typeCount]] = await this.redis.pipeline([
        ['GET', CACHE_KEYS.rateLimit(userId)],
        ['GET', CACHE_KEYS.rateLimitByType(userId, type)],
      ]) as [[null, string | null], [null, string | null]];

      return {
        total:     parseInt(total ?? '0', 10),
        typeCount: parseInt(typeCount ?? '0', 10),
      };
    } catch {
      return { total: 0, typeCount: 0 };
    }
  }
}
