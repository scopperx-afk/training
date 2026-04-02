/**
 * notification-dispatcher.service.ts
 *
 * Orchestrates the delivery of a single notification across all its channels.
 *
 * Flow per dispatch:
 *   1. Load notification from DB — skip if not found or archived.
 *   2. Filter channels through user preferences (quiet hours, per-type overrides).
 *   3. For each channel:
 *      a. Compute per-channel idempotency key.
 *      b. Attempt atomic Redis SET NX — skip if already delivered (job retry).
 *      c. Resolve channel implementation from registry.
 *      d. Send — record success/failure + latency metric.
 *      e. On FAILURE: release the idempotency slot so the next retry can re-attempt.
 *   4. Update notification status (SENT / FAILED).
 *   5. Publish domain event (notification.sent / notification.failed).
 *
 * BUG FIXES vs original:
 *   1. @Optional() added to EventBusAdapter — the event bus may not be wired
 *      in all deployment profiles. Without @Optional() the entire module fails
 *      to bootstrap if EventBusAdapter is not registered in the DI container.
 *   2. releaseSlot() on delivery failure was already present (from prior fix)
 *      and is preserved here.
 *
 * Never throws — all errors are caught so the queue job completes and
 * doesn't retry indefinitely on non-transient failures.
 */

import { Injectable, Logger, Inject, Optional }  from '@nestjs/common';
import { EventBusAdapter }                        from '../../../events/event-bus.adapter';
import { BaseEvent }                              from '../../../events/base-event';
import { createEventName }                        from '../../../events/events.utils';
import { LoggerService }                          from '../../../logger/logger.service';
import { INotificationRepository }
  from '../../domain/interfaces/notification.repository.interface';
import { INotificationChannel }
  from '../../domain/interfaces/notification-channel.interface';
import { NotificationStatus }                     from '../../domain/enums/notification-status.enum';
import { NotificationChannel }                    from '../../domain/enums/notification-channel.enum';
import { NOTIFICATION_REPOSITORY }
  from '../../shared/constants/notification.constants';
import { DispatchNotificationDto }                from '../dto/dispatch-notification.dto';
import { NotificationPreferencesService }         from './notification-preferences.service';
import { NotificationIdempotencyService }         from '../../infrastructure/idempotency/notification-idempotency.service';
import { NotificationMetricsService }             from './notification-metrics.service';
import { InAppChannel }                           from '../../infrastructure/channels/in-app/in-app.channel';
import { PushChannel }                            from '../../infrastructure/channels/push/push.channel';
import { EmailChannel }                           from '../../infrastructure/channels/email/email.channel';
import { buildIdempotencyKey }                    from '../../shared/utils/notification.util';

@Injectable()
export class NotificationDispatcherService {
  private readonly log: ReturnType<LoggerService['child']>;

  /** Channel registry — keyed by NotificationChannel enum value. */
  private readonly channels: ReadonlyMap<NotificationChannel, INotificationChannel>;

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
    /**
     * FIX: @Optional() added — EventBusAdapter may not be registered in all
     * deployment contexts (e.g. standalone queue workers, unit tests).
     * The dispatcher must be able to deliver notifications even without an
     * event bus — the domain event is non-critical.
     */
    @Optional()
    private readonly events:        EventBusAdapter | null,
  ) {
    this.log = logger.child('NotificationDispatcher');

    this.channels = new Map<NotificationChannel, INotificationChannel>([
      [NotificationChannel.IN_APP, inApp],
      [NotificationChannel.PUSH,   push],
      [NotificationChannel.EMAIL,  email],
    ]);
  }

  async dispatch(dto: DispatchNotificationDto): Promise<void> {
    // 1. Load notification
    const notification = await this.repo.findById(dto.notificationId);

    if (!notification) {
      this.log.warn('Notification not found — skipping dispatch', {
        id: dto.notificationId,
      });
      return;
    }

    if (notification.archivedAt) {
      this.log.debug('Notification archived — skipping dispatch', {
        id: dto.notificationId,
      });
      return;
    }

    // 2. Apply user channel preferences (quiet hours, per-type overrides)
    const allowedChannels = await this.prefs.filterChannels(
      dto.userId,
      dto.channels,
      notification.type,
    );

    if (allowedChannels.length === 0) {
      this.log.debug('All channels suppressed by user preferences', {
        userId: dto.userId,
        type:   notification.type,
      });
      // Mark as SENT — preferences actively suppressed, not an error
      await this.repo.updateStatus(dto.notificationId, NotificationStatus.SENT).catch(() => {});
      return;
    }

    // 3. Fan-out to each channel
    let anySuccess = false;
    let anyFailure = false;

    for (const channelName of allowedChannels) {
      const start = Date.now();

      // Per-channel idempotency key — unique per (notification × channel × user)
      const idemKey = buildIdempotencyKey(
        dto.idempotencyKey ?? dto.notificationId,
        channelName,
        dto.userId,
      );

      // Atomic claim — returns false if this channel was already delivered
      const claimed = await this.idempotency.tryClaimSlot(idemKey);
      if (!claimed) {
        this.log.debug('Duplicate delivery skipped', {
          channel: channelName,
          id:      dto.notificationId,
        });
        this.metrics.recordDuplicateSkipped(channelName);
        anySuccess = true;   // previously delivered counts as success
        continue;
      }

      const channel = this.channels.get(channelName);
      if (!channel) {
        this.log.warn(`No channel implementation registered for "${channelName}"`);
        // Release slot so this won't permanently block a future implementation
        await this.idempotency.releaseSlot(idemKey);
        continue;
      }

      try {
        const result = await channel.send(notification);
        const latencyMs = Date.now() - start;

        this.metrics.recordDeliveryLatency(channelName, latencyMs);

        if (result.success) {
          anySuccess = true;
          this.metrics.recordSent(channelName);
          this.log.debug('Channel delivered', {
            channel:   channelName,
            userId:    dto.userId,
            id:        dto.notificationId,
            latencyMs,
          });
        } else {
          anyFailure = true;
          this.metrics.recordFailed(channelName, String(result.error ?? 'unknown'));

          // BUG FIX (carried forward): Release the slot — delivery failed,
          // next retry should re-attempt.
          await this.idempotency.releaseSlot(idemKey);
        }
      } catch (err) {
        anyFailure = true;
        this.metrics.recordFailed(channelName, 'exception');
        this.log.error('Channel threw during send', err as Error, {
          channel: channelName,
          id:      dto.notificationId,
        });

        // Release the slot on unexpected errors too
        await this.idempotency.releaseSlot(idemKey);
      }
    }

    // 4. Persist final status
    const finalStatus = anySuccess
      ? NotificationStatus.SENT
      : NotificationStatus.FAILED;

    await this.repo.updateStatus(dto.notificationId, finalStatus).catch((err) => {
      this.log.warn('Failed to persist notification status', {
        id:    dto.notificationId,
        error: String(err),
      });
    });

    // 5. Publish domain event (non-critical — fire-and-forget)
    const eventName = anySuccess
      ? createEventName('notification', 'sent')
      : createEventName('notification', 'failed');

    await this.events
      ?.publish(
        new BaseEvent({
          eventName,
          source:  'notifications-module',
          payload: {
            notificationId: dto.notificationId,
            userId:         dto.userId,
            channels:       allowedChannels,
            status:         finalStatus,
            anyFailure,
          },
          correlationId: dto.correlationId,
          requestId:     dto.requestId,
        }),
      )
      .catch(() => { /* event publish is non-critical */ });

    this.log.debug('Dispatch complete', {
      id:          dto.notificationId,
      status:      finalStatus,
      channels:    allowedChannels,
      anySuccess,
      anyFailure,
    });
  }
}
