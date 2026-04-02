/**
 * notification-preferences.schema.ts
 *
 * Mongoose schema for per-user notification preferences.
 * One document per user — upserted on first update.
 *
 * Storage: MongoDB (primary) — read-through via 15-min Redis cache.
 */

import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document }                    from 'mongoose';

export type NotificationPreferencesDocument = NotificationPreferences & Document<string>;

// ─── Nested schemas ───────────────────────────────────────────────────────────

@Schema({ _id: false, versionKey: false })
class ChannelPreference {
  @Prop({ type: Boolean, required: true, default: true })
  enabled: boolean;

  /** UTC hour (0-23) when quiet period begins. */
  @Prop({ type: Number, min: 0, max: 23, default: null })
  quietStart?: number;

  /** UTC hour (0-23) when quiet period ends. */
  @Prop({ type: Number, min: 0, max: 23, default: null })
  quietEnd?: number;
}

@Schema({ _id: false, versionKey: false })
class TypePreference {
  @Prop({ type: Boolean, required: true, default: true })
  enabled: boolean;

  @Prop({ type: [String], required: true, default: [] })
  channels: string[];
}

// ─── Root schema ──────────────────────────────────────────────────────────────

@Schema({
  collection: 'notification_preferences',
  timestamps: { createdAt: 'createdAt', updatedAt: 'updatedAt' },
  versionKey: false,
})
export class NotificationPreferences {
  /** userId is the natural key — used as _id to ensure one doc per user. */
  @Prop({ type: String, required: true })
  _id: string;

  /** Per-channel settings keyed by NotificationChannel enum value. */
  @Prop({
    type: Map,
    of: ChannelPreference,
    default: () => ({
      IN_APP: { enabled: true  },
      PUSH:   { enabled: true  },
      EMAIL:  { enabled: false },
    }),
  })
  channels: Map<string, ChannelPreference>;

  /**
   * Per-type overrides keyed by notification type string.
   * E.g. { 'post.like': { enabled: false, channels: [] } }
   */
  @Prop({ type: Map, of: TypePreference, default: () => new Map() })
  types: Map<string, TypePreference>;

  updatedAt: Date;
  createdAt: Date;
}

export const NotificationPreferencesSchema = SchemaFactory.createForClass(NotificationPreferences);

NotificationPreferencesSchema.index({ _id: 1 }, { unique: true });

NotificationPreferencesSchema.virtual('userId').get(function (this: Document) {
  return this._id as string;
});

NotificationPreferencesSchema.set('toJSON',   { virtuals: true });
NotificationPreferencesSchema.set('toObject', { virtuals: true });
