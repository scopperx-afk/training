/**
 * notification.entity.ts
 *
 * Pure domain object — zero ORM or framework decorators.
 * The repository implementation maps Prisma/Mongoose results to this shape.
 */

import { NotificationType }    from '../enums/notification-type.enum';
import { NotificationChannel } from '../enums/notification-channel.enum';
import { NotificationStatus }  from '../enums/notification-status.enum';
import { NotificationPriority } from '../enums/notification-priority.enum';

export interface INotification {
  id:             string;
  userId:         string;           // recipient
  type:           NotificationType;
  title:          string;
  body:           string;
  channels:       NotificationChannel[];
  status:         NotificationStatus;
  priority:       NotificationPriority;

  /** Actor who triggered the notification (optional — system notifs have none). */
  actorId?:       string;
  actorName?:     string;
  actorAvatar?:   string;

  /** The entity the notification is about (postId, commentId, etc.). */
  entityId?:      string;
  entityType?:    string;

  /** Raw extra data the strategy/template may need. */
  data?:          Record<string, unknown>;

  /** Idempotency key — prevents duplicate notifications from retried jobs. */
  idempotencyKey?: string;

  /** Aggregation counter — set when "X and N others" logic has run. */
  aggregatedCount?: number;

  readAt?:        string;   // ISO-8601
  archivedAt?:    string;   // ISO-8601 — soft delete
  createdAt:      string;   // ISO-8601
  updatedAt:      string;   // ISO-8601
}

export class NotificationEntity implements INotification {
  id:             string;
  userId:         string;
  type:           NotificationType;
  title:          string;
  body:           string;
  channels:       NotificationChannel[];
  status:         NotificationStatus;
  priority:       NotificationPriority;
  actorId?:       string;
  actorName?:     string;
  actorAvatar?:   string;
  entityId?:      string;
  entityType?:    string;
  data?:          Record<string, unknown>;
  idempotencyKey?: string;
  aggregatedCount?: number;
  readAt?:        string;
  archivedAt?:    string;
  createdAt:      string;
  updatedAt:      string;

  constructor(props: INotification) {
    Object.assign(this, props);
  }

  get isRead(): boolean {
    return !!this.readAt;
  }

  get isArchived(): boolean {
    return !!this.archivedAt;
  }
}
