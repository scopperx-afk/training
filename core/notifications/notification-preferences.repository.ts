/**
 * notification-preferences.repository.ts
 *
 * Mongoose-backed implementation of INotificationPreferencesRepository.
 *
 * Storage: MongoDB, one document per user (userId = _id).
 * Reads are cached in Redis for 15 minutes — see NotificationCacheService.
 *
 * upsert() uses findOneAndUpdate with { upsert: true, new: true }
 * so concurrent writes are safe (last-write-wins per field).
 *
 * Map fields (channels, types) are deep-merged via dot-notation $set,
 * so partial updates don't wipe existing preferences.
 *
 * BUG FIX vs original:
 *   Mongoose `Map` fields come back from `.lean()` as plain JS objects
 *   (Record<string, V>), NOT as Map instances. The original cast them as
 *   `Record<string, X>` correctly in toEntity(), but the LeanPreferences
 *   type declared them as `Map<string, X>` — a type lie that could cause
 *   runtime errors if any code iterated them with Map methods (.get, .has).
 *   Fixed: LeanPreferences now declares these fields as Record<string, X>
 *   matching what lean() actually returns.
 */

import { Injectable, Logger }                from '@nestjs/common';
import { InjectModel }                       from '@nestjs/mongoose';
import { Model }                             from 'mongoose';
import {
  INotificationPreferencesRepository,
  INotificationPreferences,
  IChannelPreference,
  ITypePreference,
  DEFAULT_PREFERENCES,
}                                            from '../../domain/interfaces/notification-preferences.repository.interface';
import { isoNow }                            from '../../shared/utils/notification.util';
import {
  NotificationPreferences,
  NotificationPreferencesDocument,
}                                            from './notification-preferences.schema';

/**
 * Shape of the document returned by Mongoose lean() on NotificationPreferences.
 *
 * FIX: Mongoose Map fields (declared with `type: Map`) come back from lean()
 * as plain objects (Record<string, V>), NOT as ES6 Map instances.
 * Using Map<string, V> here would compile but fail at runtime for any call
 * to .get() / .has() / .forEach() / etc.
 */
type LeanPreferences = {
  _id:       string;
  channels:  Record<string, IChannelPreference>;
  types:     Record<string, ITypePreference>;
  updatedAt: Date;
  createdAt: Date;
};

@Injectable()
export class NotificationPreferencesRepository
  implements INotificationPreferencesRepository {
  private readonly logger = new Logger(NotificationPreferencesRepository.name);

  constructor(
    @InjectModel(NotificationPreferences.name)
    private readonly model: Model<NotificationPreferencesDocument>,
  ) {}

  async findByUserId(userId: string): Promise<INotificationPreferences | null> {
    const doc = await this.model
      .findById(userId)
      .lean<LeanPreferences>()
      .exec();

    return doc ? this.toEntity(doc) : null;
  }

  /**
   * Deep-merge preferences update.
   * Individual channel/type keys are merged — not replaced entirely.
   * This prevents a partial update (e.g. disabling EMAIL) from wiping PUSH settings.
   */
  async upsert(
    userId: string,
    update: Partial<INotificationPreferences>,
  ): Promise<INotificationPreferences> {
    // Build $set payload using dot-notation — only touch fields that are provided
    const setPayload: Record<string, unknown> = { updatedAt: new Date() };

    if (update.channels) {
      for (const [channel, pref] of Object.entries(update.channels)) {
        if (pref) {
          for (const [field, value] of Object.entries(pref as IChannelPreference)) {
            setPayload[`channels.${channel}.${field}`] = value;
          }
        }
      }
    }

    if (update.types) {
      for (const [type, pref] of Object.entries(update.types)) {
        if (pref) {
          for (const [field, value] of Object.entries(pref as ITypePreference)) {
            setPayload[`types.${type}.${field}`] = value;
          }
        }
      }
    }

    const doc = await this.model
      .findOneAndUpdate(
        { _id: userId },
        {
          $set:         setPayload,
          $setOnInsert: {
            _id:      userId,
            channels: DEFAULT_PREFERENCES.channels,
            types:    DEFAULT_PREFERENCES.types,
            createdAt: new Date(),
          },
        },
        { upsert: true, new: true },
      )
      .lean<LeanPreferences>()
      .exec();

    if (!doc) {
      // Extremely unlikely after upsert — defensive fallback
      this.logger.error(`Upsert returned null for userId=${userId}`);
      return { userId, ...DEFAULT_PREFERENCES, updatedAt: isoNow() };
    }

    return this.toEntity(doc);
  }

  // ─── Mapper ───────────────────────────────────────────────────────────────

  private toEntity(doc: LeanPreferences): INotificationPreferences {
    // After lean(), Mongoose Map fields are plain objects — use as-is.
    const channels = (doc.channels ?? {}) as Record<string, IChannelPreference>;
    const types    = (doc.types    ?? {}) as Record<string, ITypePreference>;

    return {
      userId:    doc._id,
      channels:  channels as INotificationPreferences['channels'],
      types,
      updatedAt: doc.updatedAt?.toISOString?.() ?? isoNow(),
    };
  }
}
