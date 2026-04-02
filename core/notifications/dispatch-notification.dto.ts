/**
 * dispatch-notification.dto.ts
 *
 * Payload carried by the queue job from OutboxProcessor → NotificationProcessor.
 */

import { NotificationChannel } from '../../domain/enums/notification-channel.enum';

export interface DispatchNotificationDto {
  notificationId:  string;
  userId:          string;
  channels:        NotificationChannel[];
  idempotencyKey?: string;
  correlationId?:  string;
  requestId?:      string;
}

export interface BatchNotificationDto {
  userIds:        string[];
  type:           string;
  title:          string;
  body:           string;
  data?:          Record<string, unknown>;
  channels?:      NotificationChannel[];
  correlationId?: string;
}
