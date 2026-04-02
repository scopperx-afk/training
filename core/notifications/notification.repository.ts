/**
 * notification.repository.ts
 *
 * Mongoose-backed implementation of INotificationRepository.
 *
 * Design decisions:
 *   - Custom string _id (UUID) — domain layer never touches ObjectId.
 *   - Cursor pagination via compound (createdAt DESC, _id DESC).
 *     FIX: Original used { _id: { $lt: cursor } } on UUID v4 strings.
 *     UUID v4 is randomly generated — its lexicographic order bears NO
 *     relation to insertion time, so "next page" would return arbitrary
 *     documents rather than the genuinely next-oldest ones.
 *     Solution: encode cursor as base64(JSON{createdAt,id}) and filter on
 *     createdAt with _id as a tie-breaker for docs with identical timestamps.
 *   - Soft-delete via archivedAt — archived docs excluded from all reads.
 *   - All Mongoose queries typed with lean() for plain JS objects (faster).
 *   - updateStatus uses updateOne for atomicity.
 *   - Lean documents mapped to INotification via toEntity().
 */

import { Injectable, Logger }          from '@nestjs/common';
import { InjectModel }                 from '@nestjs/mongoose';
import { Model, FilterQuery }          from 'mongoose';
import {
  INotificationRepository,
  INotificationFilters,
  NotificationCursor,
}                                      from '../../domain/interfaces/notification.repository.interface';
import { INotification }               from '../../domain/entities/notification.entity';
import { NotificationStatus }          from '../../domain/enums/notification-status.enum';
import { NotificationChannel }         from '../../domain/enums/notification-channel.enum';
import { NotificationPriority }        from '../../domain/enums/notification-priority.enum';
import { generateId, isoNow }          from '../../shared/utils/notification.util';
import {
  Notification,
  NotificationDocument,
}                                      from './notification.schema';

/** Shape returned by Mongoose lean() on the Notification schema. */
type LeanNotification = {
  _id:              string;
  userId:           string;
  type:             string;
  title:            string;
  body:             string;
  channels:         string[];
  status:           string;
  priority:         string;
  actorId?:         string | null;
  actorName?:       string | null;
  actorAvatar?:     string | null;
  entityId?:        string | null;
  entityType?:      string | null;
  data?:            Record<string, unknown> | null;
  idempotencyKey?:  string | null;
  aggregatedCount?: number | null;
  readAt?:          Date | null;
  archivedAt?:      Date | null;
  createdAt:        Date;
  updatedAt:        Date;
};

@Injectable()
export class NotificationRepository implements INotificationRepository {
  private readonly logger = new Logger(NotificationRepository.name);

  constructor(
    @InjectModel(Notification.name)
    private readonly model: Model<NotificationDocument>,
  ) {}

  // ─── Create ───────────────────────────────────────────────────────────────

  async create(
    data: Omit<INotification, 'id' | 'createdAt' | 'updatedAt'>,
  ): Promise<INotification> {
    const doc = await this.model.create({
      _id:             generateId(),
      userId:          data.userId,
      type:            data.type,
      title:           data.title,
      body:            data.body,
      channels:        data.channels,
      status:          data.status,
      priority:        data.priority,
      actorId:         data.actorId         ?? null,
      actorName:       data.actorName       ?? null,
      actorAvatar:     data.actorAvatar     ?? null,
      entityId:        data.entityId        ?? null,
      entityType:      data.entityType      ?? null,
      data:            data.data            ?? null,
      idempotencyKey:  data.idempotencyKey  ?? null,
      aggregatedCount: data.aggregatedCount ?? null,
    });

    return this.toEntity(doc.toObject() as LeanNotification);
  }

  // ─── Read ─────────────────────────────────────────────────────────────────

  async findById(id: string): Promise<INotification | null> {
    const doc = await this.model.findById(id).lean<LeanNotification>().exec();
    return doc ? this.toEntity(doc) : null;
  }

  /**
   * Cursor-paginated list of notifications for a user.
   *
   * Cursor encoding:
   *   The cursor is a base64url-encoded JSON object: { createdAt: string, id: string }.
   *   To get the first page, omit `cursor`.
   *   For subsequent pages, pass the `nextCursor` value from the previous response.
   *
   * FIX: The original used { _id: { $lt: cursor } } with UUID v4 strings.
   * UUID v4 is random — lexicographic order is not chronological.
   * This caused "next pages" to return random non-contiguous documents.
   * The fixed version filters on createdAt with _id as a tie-breaker.
   */
  async findByUser(filters: INotificationFilters): Promise<INotification[]> {
    const query: FilterQuery<NotificationDocument> = {
      userId:     filters.userId,
      archivedAt: null,   // exclude soft-deleted
    };

    if (filters.type)       query['type']   = filters.type;
    if (filters.status)     query['status'] = filters.status;
    if (filters.unreadOnly) query['readAt'] = null;

    // ── Compound cursor pagination ────────────────────────────────────────
    // Decode the opaque cursor into { createdAt, id } and build a compound
    // filter that is equivalent to "rows that come after this row when sorted
    // by (createdAt DESC, _id DESC)":
    //   (createdAt < cursor.createdAt) OR
    //   (createdAt = cursor.createdAt AND _id < cursor.id)
    if (filters.cursor) {
      const decoded = NotificationRepository.decodeCursor(filters.cursor);
      if (decoded) {
        query['$or'] = [
          { createdAt: { $lt: decoded.createdAt } },
          { createdAt: decoded.createdAt, _id: { $lt: decoded.id } },
        ];
      } else {
        this.logger.warn('Invalid cursor received — ignoring, returning first page', {
          cursor: filters.cursor,
        });
      }
    }

    const docs = await this.model
      .find(query)
      .sort({ createdAt: -1, _id: -1 })   // newest-first, _id tie-break
      .limit(filters.limit ?? 20)
      .lean<LeanNotification[]>()
      .exec();

    return docs.map((d) => this.toEntity(d));
  }

  async countUnread(userId: string): Promise<number> {
    return this.model.countDocuments({
      userId,
      readAt:    null,
      archivedAt: null,
    }).exec();
  }

  // ─── Mutations ────────────────────────────────────────────────────────────

  async markRead(id: string, userId: string): Promise<INotification | null> {
    const doc = await this.model
      .findOneAndUpdate(
        { _id: id, userId, archivedAt: null },
        { $set: { readAt: new Date() } },
        { new: true },
      )
      .lean<LeanNotification>()
      .exec();

    return doc ? this.toEntity(doc) : null;
  }

  async markAllRead(userId: string): Promise<number> {
    const result = await this.model.updateMany(
      { userId, readAt: null, archivedAt: null },
      { $set: { readAt: new Date() } },
    ).exec();

    return result.modifiedCount;
  }

  async archive(id: string, userId: string): Promise<INotification | null> {
    const doc = await this.model
      .findOneAndUpdate(
        { _id: id, userId },
        { $set: { archivedAt: new Date() } },
        { new: true },
      )
      .lean<LeanNotification>()
      .exec();

    return doc ? this.toEntity(doc) : null;
  }

  async updateStatus(id: string, status: NotificationStatus): Promise<void> {
    await this.model.updateOne(
      { _id: id },
      { $set: { status } },
    ).exec();
  }

  /**
   * Update the body of an existing notification (used by aggregation).
   * Also bumps aggregatedCount to reflect the new window total.
   */
  async updateAggregatedBody(
    id:              string,
    body:            string,
    aggregatedCount: number,
  ): Promise<void> {
    await this.model.updateOne(
      { _id: id },
      { $set: { body, aggregatedCount } },
    ).exec();
  }

  // ─── Cursor helpers ───────────────────────────────────────────────────────

  /**
   * Encode a notification into an opaque pagination cursor.
   * The cursor is base64url(JSON({ createdAt: ISO string, id: string })).
   * Consumers should treat this as opaque — the encoding is an
   * implementation detail and may change between releases.
   */
  static encodeCursor(notification: INotification): string {
    const payload: NotificationCursor = {
      createdAt: notification.createdAt,
      id:        notification.id,
    };
    return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  }

  /**
   * Decode an opaque cursor.
   * Returns null if the cursor is malformed (invalid base64 / JSON).
   */
  static decodeCursor(cursor: string): { createdAt: Date; id: string } | null {
    try {
      const raw = JSON.parse(
        Buffer.from(cursor, 'base64url').toString('utf8'),
      ) as NotificationCursor;

      if (typeof raw.createdAt !== 'string' || typeof raw.id !== 'string') {
        return null;
      }

      const createdAt = new Date(raw.createdAt);
      if (isNaN(createdAt.getTime())) return null;

      return { createdAt, id: raw.id };
    } catch {
      return null;
    }
  }

  // ─── Mapper ───────────────────────────────────────────────────────────────

  private toEntity(doc: LeanNotification): INotification {
    return {
      id:               doc._id,
      userId:           doc.userId,
      type:             doc.type,
      title:            doc.title,
      body:             doc.body,
      channels:         doc.channels as NotificationChannel[],
      status:           doc.status   as NotificationStatus,
      priority:         doc.priority as NotificationPriority,
      actorId:          doc.actorId          ?? undefined,
      actorName:        doc.actorName        ?? undefined,
      actorAvatar:      doc.actorAvatar      ?? undefined,
      entityId:         doc.entityId         ?? undefined,
      entityType:       doc.entityType       ?? undefined,
      data:             doc.data             ?? undefined,
      idempotencyKey:   doc.idempotencyKey   ?? undefined,
      aggregatedCount:  doc.aggregatedCount  ?? undefined,
      readAt:           doc.readAt?.toISOString(),
      archivedAt:       doc.archivedAt?.toISOString(),
      createdAt:        doc.createdAt.toISOString(),
      updatedAt:        doc.updatedAt.toISOString(),
    };
  }
}
