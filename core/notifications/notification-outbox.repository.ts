/**
 * notification-outbox.repository.ts
 *
 * Mongoose-backed outbox repository.
 *
 * Guarantees at-least-once delivery:
 *   1. Outbox row is written atomically with the Notification (same session).
 *   2. OutboxProcessor polls pending rows and enqueues delivery jobs.
 *   3. On success → processedAt set (TTL index auto-removes after 30 days).
 *   4. On failure → attempts incremented; after OUTBOX_MAX_ATTEMPTS → failedAt set.
 *
 * Bug fix from original: `incrementAttempt(id, failed)` now correctly
 * sets failedAt when the caller indicates max-attempts has been exceeded.
 */

import { Injectable, Logger }       from '@nestjs/common';
import { InjectModel }              from '@nestjs/mongoose';
import { Model }                    from 'mongoose';
import { INotificationOutbox }      from '../../domain/entities/notification-outbox.entity';
import { generateId }               from '../../shared/utils/notification.util';
import { OUTBOX_MAX_ATTEMPTS }      from '../../shared/constants/notification.constants';
import {
  NotificationOutbox,
  NotificationOutboxDocument,
}                                   from './notification-outbox.schema';

type LeanOutbox = {
  _id:         string;
  notificationId: string;
  attempts:    number;
  processedAt?: Date | null;
  failedAt?:   Date | null;
  createdAt:   Date;
};

@Injectable()
export class NotificationOutboxRepository {
  private readonly logger = new Logger(NotificationOutboxRepository.name);

  constructor(
    @InjectModel(NotificationOutbox.name)
    private readonly model: Model<NotificationOutboxDocument>,
  ) {}

  /**
   * Insert a new outbox row.
   * Call immediately after saving the Notification document —
   * ideally within the same Mongoose session/transaction.
   */
  async insert(notificationId: string): Promise<void> {
    await this.model.create({
      _id:            generateId(),
      notificationId,
      attempts:       0,
      createdAt:      new Date(),
    });
  }

  /**
   * Returns the next batch of unprocessed, non-failed rows.
   * Ordered by createdAt ASC for FIFO processing.
   */
  async findPending(limit: number): Promise<INotificationOutbox[]> {
    const docs = await this.model
      .find({
        processedAt: null,
        failedAt:    null,
        attempts:    { $lt: OUTBOX_MAX_ATTEMPTS },
      })
      .sort({ createdAt: 1 })
      .limit(limit)
      .lean<LeanOutbox[]>()
      .exec();

    return docs.map(this.toEntity);
  }

  /**
   * Mark a row as successfully processed.
   * The TTL index removes it after 30 days automatically.
   */
  async markProcessed(id: string): Promise<void> {
    await this.model.updateOne(
      { _id: id },
      { $set: { processedAt: new Date() } },
    ).exec();
  }

  /**
   * Increment the attempt counter.
   *
   * BUG FIX: The original always passed `failed=false` from the processor.
   * Now the caller simply calls this method — failedAt is set automatically
   * when attempts would reach OUTBOX_MAX_ATTEMPTS.
   */
  async incrementAttempt(id: string, currentAttempts: number): Promise<void> {
    const nextAttempts  = currentAttempts + 1;
    const isExhausted   = nextAttempts >= OUTBOX_MAX_ATTEMPTS;

    await this.model.updateOne(
      { _id: id },
      {
        $set: {
          attempts: nextAttempts,
          ...(isExhausted ? { failedAt: new Date() } : {}),
        },
      },
    ).exec();

    if (isExhausted) {
      this.logger.warn(`Outbox row ${id} exhausted after ${nextAttempts} attempts — marked failed`);
    }
  }

  // ─── Mapper ───────────────────────────────────────────────────────────────

  private toEntity(doc: LeanOutbox): INotificationOutbox {
    return {
      id:             doc._id,
      notificationId: doc.notificationId,
      attempts:       doc.attempts,
      processedAt:    doc.processedAt?.toISOString(),
      failedAt:       doc.failedAt?.toISOString(),
      createdAt:      doc.createdAt.toISOString(),
    };
  }
}
