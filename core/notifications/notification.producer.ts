/**
 * notification.producer.ts
 *
 * Enqueues notification delivery jobs to the appropriate priority queue.
 *
 * Called by:
 *   - NotificationOutboxProcessor  — standard single-notification flow.
 *   - NotificationService.batchCreate() — batch fan-out flow.
 *
 * Job routing:
 *   NotificationPriority → queue name → BullMQ job priority level.
 *   Defined in PRIORITY_QUEUE_MAP and PRIORITY_JOB_LEVEL_MAP (priority enum).
 */

import { Injectable, Logger } from '@nestjs/common';
import { QueueService }                   from '../../../queue/queue.service';
import { BaseJob }                        from '../../../queue/base-job';
import { createQueueName, createJobName } from '../../../queue/queue.utils';
import { JobPriorityLevel }               from '../../../queue/queue.types';
import {
  NotificationPriority,
  PRIORITY_QUEUE_MAP,
  PRIORITY_JOB_LEVEL_MAP,
}                                         from '../../domain/enums/notification-priority.enum';
import {
  NOTIFICATION_JOB,
  NOTIFICATION_QUEUE_MEDIUM,
}                                         from '../../shared/constants/notification.constants';
import {
  SendNotificationJobPayload,
  BatchNotificationJobPayload,
}                                         from './jobs/send-notification.job';
import { NotificationChannel }            from '../../domain/enums/notification-channel.enum';

@Injectable()
export class NotificationProducer {
  private readonly logger = new Logger(NotificationProducer.name);

  constructor(private readonly queue: QueueService) {}

  /**
   * Enqueue a single-notification delivery job.
   * Called by OutboxProcessor after a notification is persisted.
   */
  async enqueueDelivery(
    notificationId:  string,
    userId:          string,
    channels:        NotificationChannel[],
    priority:        NotificationPriority,
    idempotencyKey?: string,
    correlationId?:  string,
  ): Promise<void> {
    const queueName = PRIORITY_QUEUE_MAP[priority] ?? NOTIFICATION_QUEUE_MEDIUM;
    const jobLevel  = PRIORITY_JOB_LEVEL_MAP[priority] ?? JobPriorityLevel.NORMAL;

    await this.queue.add(
      new BaseJob<SendNotificationJobPayload>({
        queueName: createQueueName(queueName) as ReturnType<typeof createQueueName>,
        jobName:   createJobName(NOTIFICATION_JOB.SEND) as ReturnType<typeof createJobName>,
        payload: {
          notificationId,
          userId,
          channels,
          idempotencyKey,
          correlationId,
        },
        options: { priority: jobLevel, maxAttempts: 3 },
      }),
    );

    this.logger.debug(`Enqueued delivery: ${notificationId} → ${queueName}`);
  }

  /**
   * Enqueue a batch fan-out job.
   * Called by NotificationService.batchCreate() — fire-and-forget.
   */
  async enqueueBatch(
    payload:  BatchNotificationJobPayload,
    priority: NotificationPriority = NotificationPriority.LOW,
  ): Promise<void> {
    const queueName = PRIORITY_QUEUE_MAP[priority] ?? NOTIFICATION_QUEUE_MEDIUM;
    const jobLevel  = PRIORITY_JOB_LEVEL_MAP[priority] ?? JobPriorityLevel.LOW;

    await this.queue.add(
      new BaseJob<BatchNotificationJobPayload>({
        queueName: createQueueName(queueName) as ReturnType<typeof createQueueName>,
        jobName:   createJobName(NOTIFICATION_JOB.BATCH) as ReturnType<typeof createJobName>,
        payload,
        options:   { priority: jobLevel, maxAttempts: 2 },
      }),
    );

    this.logger.debug(
      `Enqueued batch: ${payload.userIds.length} users → ${queueName}`,
    );
  }
}
