/**
 * notification.listener.ts
 *
 * Listens to inbound domain events from other modules and reacts to them
 * within the Notifications module boundary.
 *
 * Responsibilities:
 *   - Reset aggregation windows when notifications are read or archived
 *     via events published by other services (e.g. a mobile client that
 *     calls a separate read-endpoint outside of this module).
 *   - Log and metric-count inbound events for observability.
 *
 * FIX: This file was imported by notification.module.ts as
 *   './infrastructure/listeners/notification.listener'
 * but did not exist, causing a hard compile error at module load time.
 *
 * Event subscriptions use EventBusAdapter (EventEmitter2 under the hood)
 * via the @OnEvent decorator pattern.
 *
 * To add a new subscription:
 *   @OnEvent('some.domain.event')
 *   async handleSomethingHappened(event: BaseEvent<YourPayload>): Promise<void> { ... }
 */

import { Injectable, Optional, Logger } from '@nestjs/common';
import { OnEvent }                       from '@nestjs/event-emitter';
import { createEventName }               from '../../../events/events.utils';
import { BaseEvent }                     from '../../../events/base-event';
import { NotificationAggregationService }
  from '../../application/services/notification-aggregation.service';
import { NotificationMetricsService }    from '../../application/services/notification-metrics.service';

// ─── Event payload shapes ─────────────────────────────────────────────────────

interface NotificationReadPayload {
  notificationId: string;
  userId:         string;
  type?:          string;
  entityId?:      string;
}

interface NotificationArchivedPayload {
  notificationId: string;
  userId:         string;
  type?:          string;
  entityId?:      string;
}

// ─── Listener ─────────────────────────────────────────────────────────────────

@Injectable()
export class NotificationListener {
  private readonly logger = new Logger(NotificationListener.name);

  constructor(
    @Optional()
    private readonly aggregation: NotificationAggregationService | null,

    @Optional()
    private readonly metrics: NotificationMetricsService | null,
  ) {}

  /**
   * When a notification is read (emitted by NotificationService.markRead),
   * reset the aggregation window so the next identical event starts fresh
   * rather than updating the now-read notification in-place.
   *
   * This handles the cross-service case where reads come in via a separate
   * path (e.g. a mobile push action that calls a different endpoint).
   */
  @OnEvent(createEventName('notification', 'read'), { async: true })
  async onNotificationRead(
    event: BaseEvent<NotificationReadPayload>,
  ): Promise<void> {
    const { userId, type, entityId } = event.payload;

    if (this.aggregation && type && entityId) {
      await this.aggregation.resetWindow(userId, type, entityId).catch((err) => {
        this.logger.warn('Failed to reset aggregation window on read', {
          error: String(err),
          userId,
          type,
          entityId,
        });
      });
    }

    this.metrics?.recordRead(userId);

    this.logger.debug('notification.read event handled', {
      notificationId: event.payload.notificationId,
      userId,
    });
  }

  /**
   * When a notification is archived, reset the aggregation window
   * so the next identical event creates a fresh notification.
   */
  @OnEvent(createEventName('notification', 'archived'), { async: true })
  async onNotificationArchived(
    event: BaseEvent<NotificationArchivedPayload>,
  ): Promise<void> {
    const { userId, type, entityId } = event.payload;

    if (this.aggregation && type && entityId) {
      await this.aggregation.resetWindow(userId, type, entityId).catch((err) => {
        this.logger.warn('Failed to reset aggregation window on archive', {
          error: String(err),
          userId,
          type,
          entityId,
        });
      });
    }

    this.logger.debug('notification.archived event handled', {
      notificationId: event.payload.notificationId,
      userId,
    });
  }

  /**
   * When a batch job completes, record the metric.
   * Payload is emitted by NotificationProcessor.processBatch().
   */
  @OnEvent(createEventName('notification', 'batch_sent'), { async: true })
  async onBatchSent(
    event: BaseEvent<{ userCount: number; type: string }>,
  ): Promise<void> {
    const { userCount, type } = event.payload;
    this.metrics?.recordCreated(type);
    this.logger.debug('Batch notification sent', { type, userCount });
  }
}
