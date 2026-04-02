/**
 * notification-outbox.schema.ts
 *
 * Mongoose schema for the Outbox document.
 * Written atomically after a Notification is saved.
 * OutboxProcessor polls and enqueues delivery jobs from this collection.
 *
 * Index strategy:
 *   PENDING POLL    — (processedAt, failedAt, attempts, createdAt) compound
 *     Covers: findPending({processedAt:null, failedAt:null, attempts:{$lt:MAX}})
 *
 *   NOTIFICATION LOOKUP — notificationId single-field index
 *     Covers: point lookup when processRow loads the parent notification.
 *
 *   TTL PROCESSED  — processedAt sparse
 *     Auto-removes successfully processed rows after 30 days.
 *
 *   TTL FAILED     — failedAt sparse  (FIX: was missing in original)
 *     Auto-removes permanently failed rows after 7 days to prevent
 *     the collection growing unboundedly with dead rows.
 */

import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document }                    from 'mongoose';
import { generateId }                  from '../../shared/utils/notification.util';

export type NotificationOutboxDocument = NotificationOutbox & Document<string>;

@Schema({
  collection: 'notification_outbox',
  versionKey: false,
})
export class NotificationOutbox {
  @Prop({ type: String, default: () => generateId() })
  _id: string;

  @Prop({ type: String, required: true, index: true })
  notificationId: string;

  @Prop({ type: Number, required: true, default: 0 })
  attempts: number;

  @Prop({ type: Date, default: null })
  processedAt?: Date;

  @Prop({ type: Date, default: null })
  failedAt?: Date;

  @Prop({ type: Date, required: true, default: () => new Date() })
  createdAt: Date;
}

export const NotificationOutboxSchema = SchemaFactory.createForClass(NotificationOutbox);

// ─── Compound indexes ──────────────────────────────────────────────────────────

/** Pending rows poll — the hot path for OutboxProcessor */
NotificationOutboxSchema.index(
  { processedAt: 1, failedAt: 1, attempts: 1, createdAt: 1 },
  { name: 'idx_outbox_pending' },
);

/**
 * TTL: auto-remove successfully processed rows after 30 days.
 * sparse:true — only indexes documents where processedAt is set,
 * keeping the index small (unprocessed rows are excluded).
 */
NotificationOutboxSchema.index(
  { processedAt: 1 },
  { expireAfterSeconds: 60 * 60 * 24 * 30, sparse: true, name: 'idx_outbox_processed_ttl' },
);

/**
 * TTL: auto-remove permanently failed rows after 7 days.
 *
 * FIX: This index was missing in the original. Without it, rows that exhaust
 * all retry attempts (failedAt set, processedAt null) remain in the collection
 * forever. Under sustained load this causes the collection to grow without
 * bound and the pending-poll index to degrade.
 */
NotificationOutboxSchema.index(
  { failedAt: 1 },
  { expireAfterSeconds: 60 * 60 * 24 * 7, sparse: true, name: 'idx_outbox_failed_ttl' },
);

NotificationOutboxSchema.virtual('id').get(function (this: Document) {
  return this._id as string;
});
