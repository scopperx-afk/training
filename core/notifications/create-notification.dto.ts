/**
 * create-notification.dto.ts
 */

import { NotificationType }     from '../../domain/enums/notification-type.enum';
import { NotificationChannel }  from '../../domain/enums/notification-channel.enum';
import { NotificationPriority } from '../../domain/enums/notification-priority.enum';

export interface CreateNotificationDto {
  userId:          string;
  type:            NotificationType;
  title:           string;
  body:            string;

  /** Override default channels for this notification type. */
  channels?:       NotificationChannel[];
  priority?:       NotificationPriority;

  actorId?:        string;
  actorName?:      string;
  actorAvatar?:    string;

  entityId?:       string;
  entityType?:     string;

  /** Extra data for templates and realtime payloads. */
  data?:           Record<string, unknown>;

  /**
   * Caller-supplied idempotency key — prevents duplicates from retried handlers.
   * Auto-generated from (userId + type + entityId + actorId) when omitted.
   */
  idempotencyKey?: string;

  correlationId?:  string;
  requestId?:      string;
}
