/**
 * notification.schema.ts
 *
 * Mongoose schema for the Notification document.
 * Uses a custom string _id (UUID) — avoids ObjectId coupling in domain layer.
 *
 * Indexes:
 *   PRIMARY LIST QUERY  — (userId, archivedAt, createdAt DESC, _id DESC)
 *     Covers: findByUser with cursor pagination, status/type filters.
 *     FIX: Original had (userId, archivedAt, createdAt DESC) without _id.
 *     The _id tie-breaker is required for stable cursor pagination when
 *     multiple documents share the same createdAt timestamp.
 *
 *   UNREAD COUNT        — (userId, readAt, archivedAt)
 *     Covers: countUnread + markAllRead scan.
 *
 *   AGGREGATION LOOKUP  — (userId, type, entityId)
 *     Covers: aggregation window key derivation.
 *
 *   IDEMPOTENCY         — idempotencyKey (unique, sparse)
 *     Covers: duplicate prevention on job retry.
 */

import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document }                    from 'mongoose';
import { generateId }                  from '../../shared/utils/notification.util';

// Re-export for injection token
export type NotificationDocument = Notification & Document<string>;

@Schema({
  collection: 'notifications',
  timestamps: { createdAt: 'createdAt', updatedAt: 'updatedAt' },
  versionKey: false,
})
export class Notification {
  /** Custom string UUID — set as _id so Mongoose uses it natively. */
  @Prop({ type: String, default: () => generateId() })
  _id: string;

  @Prop({ type: String, required: true, index: true })
  userId: string;

  @Prop({ type: String, required: true, index: true })
  type: string;

  @Prop({ type: String, required: true })
  title: string;

  @Prop({ type: String, required: true })
  body: string;

  @Prop({ type: [String], required: true })
  channels: string[];

  @Prop({ type: String, required: true, default: 'PENDING' })
  status: string;

  @Prop({ type: String, required: true, default: 'MEDIUM' })
  priority: string;

  @Prop({ type: String, default: null })
  actorId?: string;

  @Prop({ type: String, default: null })
  actorName?: string;

  @Prop({ type: String, default: null })
  actorAvatar?: string;

  @Prop({ type: String, default: null, index: true })
  entityId?: string;

  @Prop({ type: String, default: null })
  entityType?: string;

  /** Arbitrary JSON payload — passed through to templates and realtime events. */
  @Prop({ type: Object, default: null })
  data?: Record<string, unknown>;

  /** SHA-256 key preventing duplicate send on job retry. */
  @Prop({ type: String, default: null, unique: true, sparse: true })
  idempotencyKey?: string;

  /** Set when notification is part of an aggregation window. */
  @Prop({ type: Number, default: null })
  aggregatedCount?: number;

  @Prop({ type: Date, default: null })
  readAt?: Date;

  @Prop({ type: Date, default: null, index: true })
  archivedAt?: Date;

  // createdAt / updatedAt injected by timestamps option
  createdAt: Date;
  updatedAt: Date;
}

export const NotificationSchema = SchemaFactory.createForClass(Notification);

// ─── Compound indexes ──────────────────────────────────────────────────────────

/**
 * Primary list query + cursor pagination.
 *
 * FIX: Added _id to the index and changed direction to match the compound
 * cursor sort: (createdAt DESC, _id DESC).
 * Without _id in the index, Mongoose would have to do an in-memory sort for
 * the _id tie-breaker, negating the index benefit on high-cardinality pages.
 *
 * Covers: findByUser({userId, archivedAt:null}) ORDER BY createdAt DESC, _id DESC
 */
NotificationSchema.index(
  { userId: 1, archivedAt: 1, createdAt: -1, _id: -1 },
  { name: 'idx_notif_user_list' },
);

/**
 * Unread count + markAllRead scan.
 * Covers: countDocuments({userId, readAt:null, archivedAt:null})
 *         updateMany({userId, readAt:null, archivedAt:null})
 */
NotificationSchema.index(
  { userId: 1, readAt: 1, archivedAt: 1 },
  { name: 'idx_notif_unread' },
);

/**
 * Aggregation window lookup.
 * Covers: the aggregation service key derivation (userId, type, entityId).
 */
NotificationSchema.index(
  { userId: 1, type: 1, entityId: 1 },
  { name: 'idx_notif_aggregation' },
);

// ─── Virtual `id` alias ───────────────────────────────────────────────────────
NotificationSchema.virtual('id').get(function (this: Document) {
  return this._id as string;
});

NotificationSchema.set('toJSON',   { virtuals: true });
NotificationSchema.set('toObject', { virtuals: true });
