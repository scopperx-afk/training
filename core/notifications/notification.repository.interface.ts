/**
 * notification.repository.interface.ts
 */

import { INotification }       from '../entities/notification.entity';
import { NotificationStatus }  from '../enums/notification-status.enum';

/**
 * Opaque cursor payload — encoded as base64url(JSON) by NotificationRepository.
 * Consumers must treat the cursor string as opaque; only the repository
 * should encode/decode it.
 *
 * Using (createdAt, id) as the compound cursor key ensures correct ordering
 * even when multiple notifications share the same createdAt timestamp.
 *
 * FIX: Original cursor was a raw document _id (UUID v4 string).
 * UUID v4 strings are randomly ordered — they cannot be used for
 * chronological cursor pagination.
 */
export interface NotificationCursor {
  /** ISO-8601 createdAt of the last item on the current page. */
  createdAt: string;
  /** Document _id of the last item — tie-breaker for same-timestamp docs. */
  id:        string;
}

export interface INotificationFilters {
  userId?:     string;
  type?:       string;
  status?:     NotificationStatus;
  unreadOnly?: boolean;
  limit?:      number;
  /**
   * Opaque cursor for keyset pagination.
   *
   * Value: base64url-encoded JSON produced by NotificationRepository.encodeCursor().
   * Pass the `nextCursor` from the previous response to retrieve the next page.
   * Omit for the first page.
   *
   * FIX: The semantics changed from a raw _id string (broken — UUID v4 is
   * not time-ordered) to an opaque compound cursor that encodes both
   * createdAt and _id for stable, chronologically-correct pagination.
   */
  cursor?:     string;
}

export interface INotificationRepository {
  create(notification: Omit<INotification, 'id' | 'createdAt' | 'updatedAt'>): Promise<INotification>;
  findById(id: string): Promise<INotification | null>;
  findByUser(filters: INotificationFilters): Promise<INotification[]>;
  countUnread(userId: string): Promise<number>;
  markRead(id: string, userId: string): Promise<INotification | null>;
  markAllRead(userId: string): Promise<number>;
  archive(id: string, userId: string): Promise<INotification | null>;
  updateStatus(id: string, status: NotificationStatus): Promise<void>;
  /** Update the body of an existing notification — used by aggregation service. */
  updateAggregatedBody(id: string, body: string, aggregatedCount: number): Promise<void>;
}
