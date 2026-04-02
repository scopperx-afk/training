/**
 * notification.cache.ts
 *
 * All Redis/in-memory cache operations for the Notifications module.
 * Wraps CacheService (MultiLayerCacheAdapter) for L1+L2 (in-memory + Redis).
 *
 * Responsibilities:
 *   - unread count per user (60s TTL, invalidated on create/read)
 *   - notification preferences (15min TTL)
 *   - aggregation window state (30s TTL)
 *
 * Uses the CacheKey branded type from cachemanger to stay type-safe.
 */

import { Injectable, Optional, Logger } from '@nestjs/common';
import { CacheService }    from '../../../cachemanger/cache/cache.service';
import { CacheKey, CacheTag } from '../../../cachemanger/cache/cache.types';
import {
  INotificationPreferences,
} from '../../domain/interfaces/notification-preferences.repository.interface';
import {
  CACHE_KEYS,
  TTL,
} from '../../shared/constants/notification.constants';

export interface AggregationWindow {
  firstActorId:   string;
  firstActorName: string;
  count:          number;
  startedAt:      string;
  /**
   * ID of the notification document created when this window was opened.
   * Set after the first notification is persisted — used by subsequent
   * actors in the same window to update the body in-place rather than
   * creating a duplicate notification.
   *
   * FIX: This field was absent in the original implementation.
   * Without it, wasUpdated=true created a NEW notification every time
   * instead of updating the existing one.
   */
  notificationId?: string;
}

@Injectable()
export class NotificationCacheService {
  private readonly logger = new Logger(NotificationCacheService.name);

  constructor(
    @Optional() private readonly cache: CacheService | null,
  ) {}

  // ─── Unread count ─────────────────────────────────────────────────────────

  async getUnreadCount(userId: string): Promise<number | null> {
    if (!this.cache) return null;
    try {
      return await this.cache.get<number>(
        CACHE_KEYS.unreadCount(userId) as CacheKey,
      ) ?? null;
    } catch (err) {
      this.logger.warn(`getUnreadCount failed for ${userId}: ${String(err)}`);
      return null;
    }
  }

  async setUnreadCount(userId: string, count: number): Promise<void> {
    if (!this.cache) return;
    try {
      await this.cache.set(
        CACHE_KEYS.unreadCount(userId) as CacheKey,
        count,
        {
          ttlSeconds: TTL.UNREAD_COUNT,
          tags: [`notif:user:${userId}` as CacheTag],
        },
      );
    } catch (err) {
      this.logger.warn(`setUnreadCount failed for ${userId}: ${String(err)}`);
    }
  }

  async invalidateUnreadCount(userId: string): Promise<void> {
    if (!this.cache) return;
    try {
      await this.cache.delete(CACHE_KEYS.unreadCount(userId) as CacheKey);
    } catch { /* silent — next read falls through to DB */ }
  }

  // ─── Preferences ─────────────────────────────────────────────────────────

  async getPreferences(userId: string): Promise<INotificationPreferences | null> {
    if (!this.cache) return null;
    try {
      return await this.cache.get<INotificationPreferences>(
        CACHE_KEYS.preferences(userId) as CacheKey,
      ) ?? null;
    } catch (err) {
      this.logger.warn(`getPreferences failed for ${userId}: ${String(err)}`);
      return null;
    }
  }

  async setPreferences(userId: string, prefs: INotificationPreferences): Promise<void> {
    if (!this.cache) return;
    try {
      await this.cache.set(
        CACHE_KEYS.preferences(userId) as CacheKey,
        prefs,
        { ttlSeconds: TTL.PREFERENCES },
      );
    } catch (err) {
      this.logger.warn(`setPreferences failed for ${userId}: ${String(err)}`);
    }
  }

  async invalidatePreferences(userId: string): Promise<void> {
    if (!this.cache) return;
    try {
      await this.cache.delete(CACHE_KEYS.preferences(userId) as CacheKey);
    } catch { /* silent */ }
  }

  // ─── Aggregation windows ──────────────────────────────────────────────────

  async getAggregationWindow(
    userId:   string,
    type:     string,
    entityId: string,
  ): Promise<AggregationWindow | null> {
    if (!this.cache) return null;
    try {
      return await this.cache.get<AggregationWindow>(
        CACHE_KEYS.aggregation(userId, type, entityId) as CacheKey,
      ) ?? null;
    } catch (err) {
      this.logger.warn(`getAggregationWindow failed: ${String(err)}`);
      return null;
    }
  }

  async setAggregationWindow(
    userId:   string,
    type:     string,
    entityId: string,
    window:   AggregationWindow,
  ): Promise<void> {
    if (!this.cache) return;
    try {
      await this.cache.set(
        CACHE_KEYS.aggregation(userId, type, entityId) as CacheKey,
        window,
        { ttlSeconds: TTL.AGGREGATION },
      );
    } catch (err) {
      this.logger.warn(`setAggregationWindow failed: ${String(err)}`);
    }
  }

  async deleteAggregationWindow(
    userId:   string,
    type:     string,
    entityId: string,
  ): Promise<void> {
    if (!this.cache) return;
    try {
      await this.cache.delete(CACHE_KEYS.aggregation(userId, type, entityId) as CacheKey);
    } catch { /* silent */ }
  }
}
