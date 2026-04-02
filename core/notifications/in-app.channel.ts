/**
 * in-app.channel.ts
 *
 * In-app delivery channel.
 * Forwards notifications to connected WebSocket clients via the
 * IRealtimeChannel interface — fully decoupled from RealtimeService.
 *
 * The consumer wires up the concrete RealtimeService implementation:
 *   { provide: NOTIFICATION_REALTIME, useExisting: RealtimeService }
 */

import { Injectable, Logger, Inject, Optional } from '@nestjs/common';
import { INotificationChannel, IChannelDeliveryResult, IRealtimeChannel }
  from '../../../domain/interfaces/notification-channel.interface';
import { INotification }           from '../../../domain/entities/notification.entity';
import { MetricsAdapter }          from '../../../../metrics/metrics.adapter';
import {
  NOTIFICATION_REALTIME,
  REALTIME_NOTIFICATION_EVENT,
  REALTIME_BADGE_EVENT,
} from '../../../shared/constants/notification.constants';
import { NotificationChannel }     from '../../../domain/enums/notification-channel.enum';

@Injectable()
export class InAppChannel implements INotificationChannel {
  readonly channelName = NotificationChannel.IN_APP;
  private readonly logger = new Logger(InAppChannel.name);

  constructor(
    @Optional() @Inject(NOTIFICATION_REALTIME)
    private readonly realtime: IRealtimeChannel | null,

    @Optional() private readonly metrics: MetricsAdapter | null,
  ) {}

  async send(notification: INotification): Promise<IChannelDeliveryResult> {
    if (!this.realtime) {
      this.logger.warn('No IRealtimeChannel injected — in-app channel inactive');
      return { success: false, channel: this.channelName, recipients: 0,
        error: 'No realtime channel' };
    }

    try {
      // 1. Deliver the notification payload
      this.realtime.emitToUser(notification.userId, REALTIME_NOTIFICATION_EVENT, {
        id:             notification.id,
        type:           notification.type,
        title:          notification.title,
        body:           notification.body,
        actorId:        notification.actorId,
        actorName:      notification.actorName,
        actorAvatar:    notification.actorAvatar,
        entityId:       notification.entityId,
        entityType:     notification.entityType,
        data:           notification.data,
        createdAt:      notification.createdAt,
      });

      this.metrics?.increment('notification.inapp.sent');

      this.logger.debug('In-app delivered', {
        userId:         notification.userId,
        notificationId: notification.id,
        type:           notification.type,
      });

      return { success: true, channel: this.channelName, recipients: 1 };

    } catch (err) {
      this.metrics?.increment('notification.inapp.failed');
      this.logger.error('In-app delivery failed', err, {
        userId:         notification.userId,
        notificationId: notification.id,
      });
      return { success: false, channel: this.channelName, recipients: 0, error: err };
    }
  }

  /**
   * Emit an updated unread badge count to the user.
   * Called after markRead / markAllRead.
   */
  emitBadgeUpdate(userId: string, unreadCount: number): void {
    if (!this.realtime) return;
    try {
      this.realtime.emitToUser(userId, REALTIME_BADGE_EVENT, { unreadCount });
    } catch {
      /* non-critical — badge count will refresh on next load */
    }
  }
}
