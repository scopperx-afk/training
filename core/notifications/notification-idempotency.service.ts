/**
 * notification-idempotency.service.ts
 *
 * Prevents duplicate notification delivery on job retry.
 *
 * Before every send:
 *   1. Check Redis: GET idem:{key}
 *   2. If exists → skip (already delivered)
 *   3. If missing → proceed, then SET NX idem:{key} TTL=7days after success
 *
 * Uses the RedisAdapter directly (not CacheService) because we need
 * atomic SET NX — which CacheService doesn't expose directly.
 * Falls back gracefully if Redis is unavailable (allows send, may duplicate).
 */

import { Injectable, Optional, Logger } from '@nestjs/common';
import { RedisAdapter } from '../../../cachemanger/redis/adapters/redis.adapter';
import { CACHE_KEYS, TTL } from '../../shared/constants/notification.constants';

@Injectable()
export class NotificationIdempotencyService {
  private readonly logger = new Logger(NotificationIdempotencyService.name);

  constructor(
    @Optional() private readonly redis: RedisAdapter | null,
  ) {}

  /**
   * Returns true if this key was already processed (duplicate).
   * Returns false if it's safe to proceed with delivery.
   */
  async isDuplicate(idempotencyKey: string): Promise<boolean> {
    if (!this.redis?.isConnected()) return false;   // fail open

    try {
      const exists = await this.redis.exists(CACHE_KEYS.idempotency(idempotencyKey));
      return exists > 0;
    } catch (err) {
      this.logger.warn(`idempotency check failed for ${idempotencyKey}: ${String(err)}`);
      return false;   // fail open — better to duplicate than to miss
    }
  }

  /**
   * Marks an idempotency key as processed.
   * Call AFTER successful delivery.
   */
  async markProcessed(idempotencyKey: string): Promise<void> {
    if (!this.redis?.isConnected()) return;

    try {
      await this.redis.set(
        CACHE_KEYS.idempotency(idempotencyKey),
        '1',
        { ttlSeconds: TTL.IDEMPOTENCY, nx: true },
      );
    } catch (err) {
      this.logger.warn(`idempotency markProcessed failed for ${idempotencyKey}: ${String(err)}`);
    }
  }

  /**
   * Atomic check-and-claim in one operation.
   * Returns true if successfully claimed (not a duplicate).
   * Returns false if already claimed (duplicate).
   */
  async tryClaimSlot(idempotencyKey: string): Promise<boolean> {
    if (!this.redis?.isConnected()) return true;   // fail open

    try {
      const result = await this.redis.set(
        CACHE_KEYS.idempotency(idempotencyKey),
        '1',
        { ttlSeconds: TTL.IDEMPOTENCY, nx: true },
      );
      return result === 'OK';
    } catch (err) {
      this.logger.warn(`idempotency tryClaimSlot failed for ${idempotencyKey}: ${String(err)}`);
      return true;   // fail open
    }
  }
}
