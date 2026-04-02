/**
 * notification-preferences.service.ts
 *
 * Manages per-user notification delivery preferences.
 *
 * Read path:  Redis cache (15min TTL) → MongoDB → DEFAULT_PREFERENCES
 * Write path: MongoDB upsert → invalidate Redis cache
 *
 * filterChannels() applies three layers of filtering:
 *   1. Global channel enabled/disabled flag
 *   2. Per-type override (if configured — takes precedence over global)
 *   3. Push quiet hours check (UTC, handles midnight crossover)
 *
 * Never throws — getPreferences() always returns something usable.
 */

import { Injectable, Inject, Optional, Logger } from '@nestjs/common';
import {
  INotificationPreferencesRepository,
  INotificationPreferences,
  DEFAULT_PREFERENCES,
}                                                from '../../domain/interfaces/notification-preferences.repository.interface';
import { NotificationChannel }                   from '../../domain/enums/notification-channel.enum';
import { NOTIFICATION_PREF_REPOSITORY }          from '../../shared/constants/notification.constants';
import { NotificationCacheService }              from '../../infrastructure/cache/notification.cache';
import { isQuietHour, isoNow }                   from '../../shared/utils/notification.util';

@Injectable()
export class NotificationPreferencesService {
  private readonly logger = new Logger(NotificationPreferencesService.name);

  constructor(
    @Inject(NOTIFICATION_PREF_REPOSITORY)
    private readonly repo: INotificationPreferencesRepository,

    private readonly cache: NotificationCacheService,
  ) {}

  /**
   * Fetch user preferences.
   * Read order: Redis → MongoDB → defaults.
   * This method never throws.
   */
  async getPreferences(userId: string): Promise<INotificationPreferences> {
    // L1/L2 cache
    const cached = await this.cache.getPreferences(userId);
    if (cached) return cached;

    // MongoDB
    try {
      const stored = await this.repo.findByUserId(userId);
      if (stored) {
        await this.cache.setPreferences(userId, stored);
        return stored;
      }
    } catch (err) {
      this.logger.warn(
        `Failed to load preferences for userId=${userId}: ${String(err)}`,
      );
    }

    // Fallback — always return something usable
    return {
      userId,
      ...DEFAULT_PREFERENCES,
      updatedAt: isoNow(),
    };
  }

  async updatePreferences(
    userId: string,
    update: Partial<INotificationPreferences>,
  ): Promise<INotificationPreferences> {
    const updated = await this.repo.upsert(userId, {
      ...update,
      updatedAt: isoNow(),
    });
    await this.cache.invalidatePreferences(userId);
    return updated;
  }

  /**
   * Returns the subset of `requestedChannels` that should actually receive
   * this notification, after applying user preferences.
   *
   * Channels are excluded when:
   *   • The global channel preference is disabled.
   *   • A per-type override exists and the channel is not in its list.
   *   • The per-type override sets enabled=false.
   *   • The PUSH channel is in a quiet-hour window.
   */
  async filterChannels(
    userId:            string,
    requestedChannels: NotificationChannel[],
    type:              string,
  ): Promise<NotificationChannel[]> {
    const prefs = await this.getPreferences(userId);

    return requestedChannels.filter((channel) => {
      const channelPref = prefs.channels[channel];

      // ── 1. Global channel toggle ──────────────────────────────────────────
      if (channelPref && !channelPref.enabled) return false;

      // ── 2. Per-type override ──────────────────────────────────────────────
      const typePref = prefs.types[type];
      if (typePref) {
        if (!typePref.enabled)                        return false;
        if (!typePref.channels.includes(channel))    return false;
      }

      // ── 3. Push quiet hours ───────────────────────────────────────────────
      if (
        channel === NotificationChannel.PUSH &&
        channelPref &&
        channelPref.quietStart !== undefined &&
        channelPref.quietEnd   !== undefined
      ) {
        if (isQuietHour(channelPref.quietStart, channelPref.quietEnd)) {
          return false;
        }
      }

      return true;
    });
  }
}
