/**
 * notification-preferences.service.ts
 *
 * Manages per-user notification preferences.
 *
 * Storage: MongoDB (primary) + Redis cache (read-through, 15min TTL).
 * The MongoDB adapter is injected via NOTIFICATION_PREF_REPOSITORY token
 * — the consumer provides the concrete Mongoose implementation.
 *
 * Default preferences:
 *   IN_APP: enabled, PUSH: enabled, EMAIL: disabled.
 * Users can disable per-channel and per-type granularly.
 */

import { Injectable, Inject, Optional, Logger } from '@nestjs/common';
import {
  INotificationPreferencesRepository,
  INotificationPreferences,
  DEFAULT_PREFERENCES,
} from '../../domain/interfaces/notification-preferences.repository.interface';
import { NotificationChannel }   from '../../domain/enums/notification-channel.enum';
import { NOTIFICATION_PREF_REPOSITORY }
  from '../../shared/constants/notification.constants';
import { NotificationCacheService } from '../../infrastructure/cache/notification.cache';
import { isoNow }                   from '../../shared/utils/notification.util';

@Injectable()
export class NotificationPreferencesService {
  private readonly logger = new Logger(NotificationPreferencesService.name);

  constructor(
    @Inject(NOTIFICATION_PREF_REPOSITORY)
    private readonly repo: INotificationPreferencesRepository,

    private readonly cache: NotificationCacheService,
  ) {}

  /**
   * Get user preferences.
   * Cache → MongoDB → default (never throws).
   */
  async getPreferences(userId: string): Promise<INotificationPreferences> {
    // 1. Redis cache
    const cached = await this.cache.getPreferences(userId);
    if (cached) return cached;

    // 2. MongoDB
    try {
      const stored = await this.repo.findByUserId(userId);
      if (stored) {
        await this.cache.setPreferences(userId, stored);
        return stored;
      }
    } catch (err) {
      this.logger.warn(`Failed to load preferences for ${userId}: ${String(err)}`);
    }

    // 3. Default — never fail silently, always return something usable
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
    const updated = await this.repo.upsert(userId, { ...update, updatedAt: isoNow() });
    await this.cache.invalidatePreferences(userId);
    return updated;
  }

  /**
   * Returns which channels should actually receive this notification
   * after applying user preferences.
   *
   * Checks:
   *   1. Global channel enabled/disabled
   *   2. Per-type channel preference (if configured)
   *   3. Quiet hours for push channel
   */
  async filterChannels(
    userId:           string,
    requestedChannels: NotificationChannel[],
    type:             string,
  ): Promise<NotificationChannel[]> {
    const prefs = await this.getPreferences(userId);
    const now   = new Date().getUTCHours();

    return requestedChannels.filter((channel) => {
      // Global channel preference
      const channelPref = prefs.channels[channel];
      if (channelPref && !channelPref.enabled) return false;

      // Per-type preference (if specified overrides global)
      const typePref = prefs.types[type];
      if (typePref) {
        if (!typePref.enabled) return false;
        if (!typePref.channels.includes(channel)) return false;
      }

      // Quiet hours for push
      if (channel === NotificationChannel.PUSH && channelPref) {
        const { quietStart, quietEnd } = channelPref;
        if (quietStart !== undefined && quietEnd !== undefined) {
          if (quietStart <= quietEnd) {
            if (now >= quietStart && now < quietEnd) return false;
          } else {
            if (now >= quietStart || now < quietEnd) return false;
          }
        }
      }

      return true;
    });
  }
}
