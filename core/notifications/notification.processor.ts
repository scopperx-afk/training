/**
 * notification.processor.ts
 *
 * @ProcessJob handlers for all three notification priority queues.
 * Calls NotificationDispatcherService which does the actual fan-out.
 */

import { Injectable, Logger } from '@nestjs/common';
import { ProcessJob }                     from '../../../queue/queue.decorator';
import { ProcessingJob }                  from '../../../queue/queue.types';
import { createQueueName, createJobName } from '../../../queue/queue.utils';
import { NotificationDispatcherService }  from '../../application/services/notification-dispatcher.service';
import { NotificationService }            from '../../application/services/notification.service';
import {
  NOTIFICATION_QUEUE_HIGH,
  NOTIFICATION_QUEUE_MEDIUM,
  NOTIFICATION_QUEUE_LOW,
  NOTIFICATION_JOB,
} from '../../shared/constants/notification.constants';
import {
  SendNotificationJobPayload,
  BatchNotificationJobPayload,
} from './jobs/send-notification.job';
import { NotificationChannel } from '../../domain/enums/notification-channel.enum';
import { NotificationPriority } from '../../domain/enums/notification-priority.enum';

@Injectable()
export class NotificationProcessor {
  private readonly logger = new Logger(NotificationProcessor.name);

  constructor(
    private readonly dispatcher: NotificationDispatcherService,
    private readonly service:    NotificationService,
  ) {}

  // ─── HIGH priority queue ──────────────────────────────────────────────────

  @ProcessJob(
    createQueueName(NOTIFICATION_QUEUE_HIGH),
    { jobName: createJobName(NOTIFICATION_JOB.SEND) },
  )
  async processHighSend(job: ProcessingJob<SendNotificationJobPayload>): Promise<void> {
    await this.handleSend(job);
  }

  // ─── MEDIUM priority queue ────────────────────────────────────────────────

  @ProcessJob(
    createQueueName(NOTIFICATION_QUEUE_MEDIUM),
    { jobName: createJobName(NOTIFICATION_JOB.SEND) },
  )
  async processMediumSend(job: ProcessingJob<SendNotificationJobPayload>): Promise<void> {
    await this.handleSend(job);
  }

  @ProcessJob(
    createQueueName(NOTIFICATION_QUEUE_MEDIUM),
    { jobName: createJobName(NOTIFICATION_JOB.BATCH) },
  )
  async processBatch(job: ProcessingJob<BatchNotificationJobPayload>): Promise<void> {
    const { userIds, type, title, body, data, channels, correlationId } = job.payload;

    this.logger.debug(`Batch job: ${userIds.length} users type=${type}`);

    // Process in chunks to avoid overwhelming the DB/queue
    const CHUNK = 100;
    for (let i = 0; i < userIds.length; i += CHUNK) {
      const slice = userIds.slice(i, i + CHUNK);
      await Promise.allSettled(
        slice.map((userId) =>
          this.service.create({
            userId,
            type,
            title,
            body,
            data,
            channels:      channels ?? [NotificationChannel.IN_APP, NotificationChannel.PUSH],
            priority:      NotificationPriority.LOW,
            correlationId,
          }),
        ),
      );
    }
  }

  // ─── LOW priority queue ───────────────────────────────────────────────────

  @ProcessJob(
    createQueueName(NOTIFICATION_QUEUE_LOW),
    { jobName: createJobName(NOTIFICATION_JOB.SEND) },
  )
  async processLowSend(job: ProcessingJob<SendNotificationJobPayload>): Promise<void> {
    await this.handleSend(job);
  }

  // ─── Shared handler ───────────────────────────────────────────────────────

  private async handleSend(job: ProcessingJob<SendNotificationJobPayload>): Promise<void> {
    const { notificationId, userId, channels, idempotencyKey } = job.payload;

    this.logger.debug(`Processing delivery: ${notificationId} user=${userId}`);

    await this.dispatcher.dispatch({
      notificationId,
      userId,
      channels,
      idempotencyKey,
      correlationId: job.correlationId,
      requestId:     job.requestId,
    });
  }
}
