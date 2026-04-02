/**
 * create-notification.dto.ts
 */

import { NotificationType }    from '../../domain/enums/notification-type.enum';
import { NotificationChannel } from '../../domain/enums/notification-channel.enum';
import { NotificationPriority } from '../../domain/enums/notification-priority.enum';

export interface CreateNotificationDto {
  userId:         string;
  type:           NotificationType;
  title:          string;
  body:           string;

  /** Override default channels for this notification type. */
  channels?:      NotificationChannel[];
  priority?:      NotificationPriority;

  actorId?:       string;
  actorName?:     string;
  actorAvatar?:   string;

  entityId?:      string;
  entityType?:    string;

  /** Extra data available to the template engine. */
  data?:          Record<string, unknown>;

  /**
   * Caller-provided idempotency key — prevents duplicate notifications
   * from retried event handlers.  If omitted, one is auto-generated from
   * (userId + type + entityId + actorId) during creation.
   */
  idempotencyKey?: string;

  correlationId?: string;
  requestId?:     string;
}
