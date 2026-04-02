/**
 * notification-preferences.repository.interface.ts
 *
 * Pluggable preferences storage contract.
 * The MongoDB/Mongoose implementation is in:
 *   infrastructure/preferences/notification-preferences.repository.ts
 *
 * Consumer wires up via DI token NOTIFICATION_PREF_REPOSITORY.
 */

import { NotificationChannel }  from '../enums/notification-channel.enum';

export interface IChannelPreference {
  enabled:      boolean;
  /** UTC hour (0–23) when push quiet period begins. */
  quietStart?:  number;
  /** UTC hour (0–23) when push quiet period ends. */
  quietEnd?:    number;
}

export interface ITypePreference {
  enabled:  boolean;
  channels: NotificationChannel[];
}

export interface INotificationPreferences {
  userId:    string;
  /** Per-channel global settings. */
  channels:  Partial<Record<NotificationChannel, IChannelPreference>>;
  /** Per-type overrides — take precedence over channel settings. */
  types:     Record<string, ITypePreference>;
  updatedAt: string;   // ISO-8601
}

/** Defaults applied on first access when no user preferences exist. */
export const DEFAULT_PREFERENCES: Omit<INotificationPreferences, 'userId' | 'updatedAt'> = {
  channels: {
    [NotificationChannel.IN_APP]: { enabled: true  },
    [NotificationChannel.PUSH]:   { enabled: true  },
    [NotificationChannel.EMAIL]:  { enabled: false },
  },
  types: {},
};

export interface INotificationPreferencesRepository {
  findByUserId(userId: string): Promise<INotificationPreferences | null>;
  upsert(
    userId: string,
    update: Partial<INotificationPreferences>,
  ): Promise<INotificationPreferences>;
}
