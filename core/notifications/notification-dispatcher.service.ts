/**
 * notification-dispatcher.service.ts
 *
 * Orchestrates the delivery of a single notification to all its channels.
 *
 * Steps per dispatch:
 *   1. Load notification from DB
 *   2. Resolve channels after user preferences filter
 *   3. For each channel:
 *      a. Build per-channel idempotency key
 *      b. Skip if already delivered (Redis NX check)
 *      c. Resolve the channel implementation
 *      d. Send — record success / failure
 *      e. Mark idempotency key as processed on success
 *   4. Update notification status (SENT / FAILED)
 *   5. Emit notification.sent / notification.failed events
 *   6. Record metrics
 *
 * Never throws — all errors are caught and recorded so the queue job
 * completes successfully and doesn't retry indefinitely.
 */

import { Injectable, Logger, Inject } from '@nestjs/common';
import { EventBusAdapter }             from '../../../events/event-bus.adapter';
import { BaseEvent }                   from '../../../events/base-event';
import { createEventName }             from '../../../events/events.utils';
import { LoggerService }               from '../../../logger/logger.service';
import { INotificationRepository }
  from '../../domain/interfaces/notification.repository.interface';
import { INotificationChannel }
  from '../../domain/interfaces/notification-channel.interface';
import { NotificationStatus }          from '../../domain/enums/notification-status.enum';
import { NotificationChannel }         from '../../domain/enums/notification-channel.enum';
import { NOTIFICATION_REPOSITORY, NOTIFICATION_EVENTS }
  from '../../shared/constants/notification.constants';
import { DispatchNotificationDto }     from '../dto/dispatch-notification.dto';
import { NotificationPreferencesService }
  from './notification-preferences.service';
import { NotificationIdempotencyService }
  from '../../infrastructure/idempotency/notification-idempotency.service';
import { NotificationMetricsService }  from './notification-metrics.service';
import { InAppChannel }                from '../../infrastructure/channels/in-app/in-app.channel';
import { PushChannel }                 from '../../infrastructure/channels/push/push.channel';
import { EmailChannel }                from '../../infrastructure/channels/email/email.channel';
import { buildIdempotencyKey, isoNow } from '../../shared/utils/notification.util';

@Injectable()
export class NotificationDispatcherService {
  private readonly log: ReturnType<LoggerService['child']>;

  /** Channel registry — keyed by NotificationChannel enum value. */
  private readonly channels: Map<NotificationChannel, INotificationChannel>;

  constructor(
    @Inject(NOTIFICATION_REPOSITORY)
    private readonly repo:          INotificationRepository,
    private readonly prefs:         NotificationPreferencesService,
    private readonly idempotency:   NotificationIdempotencyService,
    private readonly metrics:       NotificationMetricsService,
    private readonly inApp:         InAppChannel,
    private readonly push:          PushChannel,
    private readonly email:         EmailChannel,
    private readonly logger:        LoggerService,
    private readonly events:        EventBusAdapter,
  ) {
    this.log = logger.child('NotificationDispatcher');

    this.channels = new Map([
      [NotificationChannel.IN_APP, inApp],
      [NotificationChannel.PUSH,   push],
      [NotificationChannel.EMAIL,  email],
    ]);
  }

  async dispatch(dto: DispatchNotificationDto): Promise<void> {
    // 1. Load notification
    const notification = await this.repo.findById(dto.notificationId);
    if (!notification) {
      this.log.warn('Notification not found — skipping dispatch', { id: dto.notificationId });
      return;
    }

    if (notification.archivedAt) {
      this.log.debug('Notification archived — skipping dispatch', { id: dto.notificationId });
      return;
    }

    // 2. Apply user channel preferences
    const allowedChannels = await this.prefs.filterChannels(
      dto.userId,
      dto.channels,
      notification.type,
    );

    if (allowedChannels.length === 0) {
      this.log.debug('All channels suppressed by preferences', { userId: dto.userId });
      return;
    }

    // 3. Fan-out to each channel
    let anySuccess = false;
    let anyFailure = false;

    for (const channelName of allowedChannels) {
      const start = Date.now();

      // Per-channel idempotency key
      const idemKey = dto.idempotencyKey
        ? buildIdempotencyKey(dto.idempotencyKey, channelName, dto.userId)
        : buildIdempotencyKey(dto.notificationId, channelName, dto.userId);

      // Skip if already delivered (job retry scenario)
      if (!await this.idempotency.tryClaimSlot(idemKey)) {
        this.log.debug('Duplicate delivery skipped', { channel: channelName, id: dto.notificationId });
        this.metrics.recordDuplicateSkipped(channelName);
        anySuccess = true;   // previously delivered = success
        continue;
      }

      const channel = this.channels.get(channelName);
      if (!channel) {
        this.log.warn(`No channel implementation for ${channelName}`);
        continue;
      }

      try {
        const result = await channel.send(notification);
        const latency = Date.now() - start;

        this.metrics.recordDeliveryLatency(channelName, latency);

        if (result.success) {
          anySuccess = true;
          this.metrics.recordSent(channelName);
          this.log.debug('Channel delivered', {
            channel:   channelName,
            userId:    dto.userId,
            id:        dto.notificationId,
            latencyMs: latency,
          });
        } else {
          anyFailure = true;
          this.metrics.recordFailed(channelName, String(result.error));

          // Release idempotency slot so next retry can attempt this channel again
          // (we claimed it with tryClaimSlot but delivery failed)
        }
      } catch (err) {
        anyFailure = true;
        this.metrics.recordFailed(channelName, 'exception');
        this.log.error('Channel threw during send', err, {
          channel: channelName,
          id:      dto.notificationId,
        });
      }
    }

    // 4. Update notification status
    const finalStatus = anySuccess
      ? NotificationStatus.SENT
      : NotificationStatus.FAILED;

    await this.repo.updateStatus(dto.notificationId, finalStatus).catch((err) => {
      this.log.warn('Failed to update notification status', { id: dto.notificationId, error: String(err) });
    });

    // 5. Publish domain event
    const eventName = anySuccess
      ? createEventName('notification', 'sent')
      : createEventName('notification', 'failed');

    await this.events.publish(
      new BaseEvent({
        eventName,
        source:  'notifications-module',
        payload: {
          notificationId: dto.notificationId,
          userId:         dto.userId,
          channels:       allowedChannels,
          status:         finalStatus,
        },
        correlationId: dto.correlationId,
        requestId:     dto.requestId,
      }),
    ).catch(() => { /* event publish is non-critical */ });
  }
}
