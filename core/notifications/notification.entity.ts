/**
 * notification.entity.ts
 *
 * Pure domain object — zero ORM or framework decorators.
 * The Mongoose repository maps documents to this shape.
 */

import { NotificationType }     from '../enums/notification-type.enum';
import { NotificationChannel }  from '../enums/notification-channel.enum';
import { NotificationStatus }   from '../enums/notification-status.enum';
import { NotificationPriority } from '../enums/notification-priority.enum';

export interface INotification {
  id:              string;
  /** Recipient user ID. */
  userId:          string;
  type:            NotificationType;
  title:           string;
  body:            string;
  channels:        NotificationChannel[];
  status:          NotificationStatus;
  priority:        NotificationPriority;

  /** Actor who triggered the notification. Absent on system notifications. */
  actorId?:        string;
  actorName?:      string;
  actorAvatar?:    string;

  /** Entity the notification relates to (postId, commentId, …). */
  entityId?:       string;
  entityType?:     string;

  /** Arbitrary extra data — passed through to templates and realtime events. */
  data?:           Record<string, unknown>;

  /** SHA-256 idempotency key — prevents duplicate sends on job retry. */
  idempotencyKey?: string;

  /** Set when "X and N others…" aggregation logic has run. */
  aggregatedCount?: number;

  readAt?:         string;   // ISO-8601
  archivedAt?:     string;   // ISO-8601 — soft delete
  createdAt:       string;   // ISO-8601
  updatedAt:       string;   // ISO-8601
}

export class NotificationEntity implements INotification {
  id:               string;
  userId:           string;
  type:             NotificationType;
  title:            string;
  body:             string;
  channels:         NotificationChannel[];
  status:           NotificationStatus;
  priority:         NotificationPriority;
  actorId?:         string;
  actorName?:       string;
  actorAvatar?:     string;
  entityId?:        string;
  entityType?:      string;
  data?:            Record<string, unknown>;
  idempotencyKey?:  string;
  aggregatedCount?: number;
  readAt?:          string;
  archivedAt?:      string;
  createdAt:        string;
  updatedAt:        string;

  constructor(props: INotification) {
    Object.assign(this, props);
  }

  get isRead():     boolean { return !!this.readAt; }
  get isArchived(): boolean { return !!this.archivedAt; }
}
