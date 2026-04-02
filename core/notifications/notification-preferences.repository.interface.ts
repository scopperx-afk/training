/**
 * notification-preferences.repository.interface.ts
 *
 * Pluggable preferences storage — consumer wires up MongoDB, Prisma, or
 * any other implementation via the DI token NOTIFICATION_PREF_REPOSITORY.
 */

import { NotificationChannel } from '../enums/notification-channel.enum';
import { NotificationPriority } from '../enums/notification-priority.enum';

export interface IChannelPreference {
  enabled:   boolean;
  /** Optional quiet hours (e.g. no push between 23:00–07:00 local). */
  quietStart?: number;   // hour 0-23
  quietEnd?:   number;   // hour 0-23
}

export interface ITypePreference {
  enabled:  boolean;
  channels: NotificationChannel[];
}

export interface INotificationPreferences {
  userId:    string;
  channels:  Partial<Record<NotificationChannel, IChannelPreference>>;
  types:     Record<string, ITypePreference>;
  updatedAt: string;
}

export const DEFAULT_PREFERENCES: Omit<INotificationPreferences, 'userId' | 'updatedAt'> = {
  channels: {
    [NotificationChannel.IN_APP]: { enabled: true },
    [NotificationChannel.PUSH]:   { enabled: true },
    [NotificationChannel.EMAIL]:  { enabled: false },
  },
  types: {},
};

export interface INotificationPreferencesRepository {
  findByUserId(userId: string): Promise<INotificationPreferences | null>;
  upsert(userId: string, prefs: Partial<INotificationPreferences>): Promise<INotificationPreferences>;
}
