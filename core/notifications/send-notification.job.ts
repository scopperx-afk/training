/**
 * send-notification.job.ts — typed job payload definitions
 */

import { NotificationChannel } from '../../../domain/enums/notification-channel.enum';

export interface SendNotificationJobPayload {
  notificationId:  string;
  userId:          string;
  channels:        NotificationChannel[];
  idempotencyKey?: string;
  correlationId?:  string;
  requestId?:      string;
}

export interface BatchNotificationJobPayload {
  userIds:         string[];
  type:            string;
  title:           string;
  body:            string;
  data?:           Record<string, unknown>;
  channels?:       NotificationChannel[];
  correlationId?:  string;
}
