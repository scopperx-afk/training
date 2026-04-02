/**
 * notification-idempotency.service.ts
 *
 * Prevents duplicate notification delivery on BullMQ job retries.
 *
 * Algorithm — per (notification × channel × user):
 *   1. tryClaimSlot(key) — atomic Redis SET NX EX → returns true if claimed.
 *   2. On delivery SUCCESS → slot stays; it expires after IDEMPOTENCY_TTL (7 days).
 *   3. On delivery FAILURE → call releaseSlot(key) to delete it.
 *      This allows the next job attempt to re-try the channel.
 *
 * BUG FIX (original code):
 *   releaseSlot() was missing entirely — failed deliveries permanently
 *   claimed the idempotency key, silently blocking all future retry attempts
 *   for that (notification × channel) pair.
 *
 * Fail-open: if Redis is unavailable, all methods allow the delivery through.
 * This may cause duplicate sends during Redis outages — acceptable trade-off
 * vs silently dropping notifications.
 *
 * Uses RedisAdapter directly (not CacheService) because we need
 * atomic SET NX which the generic CacheService does not expose.
 */

import { Injectable, Optional, Logger } from '@nestjs/common';
import { RedisAdapter }                  from '../../../cachemanger/redis/adapters/redis.adapter';
import { CACHE_KEYS, TTL }              from '../../shared/constants/notification.constants';

@Injectable()
export class NotificationIdempotencyService {
  private readonly logger = new Logger(NotificationIdempotencyService.name);

  constructor(
    @Optional() private readonly redis: RedisAdapter | null,
  ) {}

  /**
   * Atomic check-and-claim.
   * Returns true  → caller may proceed with delivery (slot claimed).
   * Returns false → slot already exists (duplicate — skip delivery).
   */
  async tryClaimSlot(idempotencyKey: string): Promise<boolean> {
    if (!this.isConnected()) return true;   // fail-open

    try {
      const result = await this.redis!.set(
        CACHE_KEYS.idempotency(idempotencyKey),
        '1',
        { ttlSeconds: TTL.IDEMPOTENCY, nx: true },
      );
      // Redis SET NX returns 'OK' on success, null on key-already-exists
      return result === 'OK';
    } catch (err) {
      this.logger.warn(`tryClaimSlot failed for key=${idempotencyKey}: ${String(err)}`);
      return true;   // fail-open
    }
  }

  /**
   * Release a previously claimed slot.
   * MUST be called after a failed delivery so the next job retry can re-claim.
   *
   * BUG FIX: This method was absent in the original implementation.
   */
  async releaseSlot(idempotencyKey: string): Promise<void> {
    if (!this.isConnected()) return;

    try {
      await this.redis!.del(CACHE_KEYS.idempotency(idempotencyKey));
    } catch (err) {
      // Non-fatal — worst case the retry is treated as a duplicate and skipped.
      // The 7-day TTL will eventually expire the stale key.
      this.logger.warn(`releaseSlot failed for key=${idempotencyKey}: ${String(err)}`);
    }
  }

  /**
   * Check whether a key has already been claimed.
   * Use for read-only audit — does not modify state.
   */
  async isDuplicate(idempotencyKey: string): Promise<boolean> {
    if (!this.isConnected()) return false;

    try {
      const exists = await this.redis!.exists(CACHE_KEYS.idempotency(idempotencyKey));
      return exists > 0;
    } catch (err) {
      this.logger.warn(`isDuplicate check failed for key=${idempotencyKey}: ${String(err)}`);
      return false;   // fail-open
    }
  }

  // ─── Private helpers ──────────────────────────────────────────────────────

  private isConnected(): boolean {
    return !!(this.redis?.isConnected?.());
  }
}
