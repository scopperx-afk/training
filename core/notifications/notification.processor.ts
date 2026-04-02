/**
 * notification.processor.ts
 *
 * BullMQ job handlers for all three notification priority queues.
 * Delegates to NotificationDispatcherService (single-send)
 * and NotificationService.create() (batch fan-out).
 *
 * Priority routing:
 *   HIGH   — mentions, DMs, security alerts
 *   MEDIUM — comments, replies
 *   LOW    — likes, follows, batch jobs
 *
 * Batch jobs are chunked at 100 users per iteration to avoid
 * memory pressure and DB connection saturation on large fan-outs.
 */

import { Injectable, Logger }             from '@nestjs/common';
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
}                                         from '../../shared/constants/notification.constants';
import {
  SendNotificationJobPayload,
  BatchNotificationJobPayload,
}                                         from './jobs/send-notification.job';
import { NotificationChannel }            from '../../domain/enums/notification-channel.enum';
import { NotificationPriority }           from '../../domain/enums/notification-priority.enum';

const BATCH_CHUNK_SIZE = 100;

@Injectable()
export class NotificationProcessor {
  private readonly logger = new Logger(NotificationProcessor.name);

  constructor(
    private readonly dispatcher: NotificationDispatcherService,
    private readonly service:    NotificationService,
  ) {}

  // ─── HIGH priority ────────────────────────────────────────────────────────

  @ProcessJob(
    createQueueName(NOTIFICATION_QUEUE_HIGH),
    { jobName: createJobName(NOTIFICATION_JOB.SEND) },
  )
  async processHighSend(
    job: ProcessingJob<SendNotificationJobPayload>,
  ): Promise<void> {
    await this.handleSend(job);
  }

  // ─── MEDIUM priority ──────────────────────────────────────────────────────

  @ProcessJob(
    createQueueName(NOTIFICATION_QUEUE_MEDIUM),
    { jobName: createJobName(NOTIFICATION_JOB.SEND) },
  )
  async processMediumSend(
    job: ProcessingJob<SendNotificationJobPayload>,
  ): Promise<void> {
    await this.handleSend(job);
  }

  @ProcessJob(
    createQueueName(NOTIFICATION_QUEUE_MEDIUM),
    { jobName: createJobName(NOTIFICATION_JOB.BATCH) },
  )
  async processBatch(
    job: ProcessingJob<BatchNotificationJobPayload>,
  ): Promise<void> {
    const { userIds, type, title, body, data, channels, correlationId } = job.payload;

    this.logger.debug(`Batch job: ${userIds.length} users, type=${type}`);

    // Fan-out in chunks — avoids overwhelming DB + queue on massive fan-outs
    for (let i = 0; i < userIds.length; i += BATCH_CHUNK_SIZE) {
      const slice = userIds.slice(i, i + BATCH_CHUNK_SIZE);

      // allSettled — one user's failure doesn't abort the rest
      await Promise.allSettled(
        slice.map((userId) =>
          this.service.create({
            userId,
            type,
            title,
            body,
            data,
            channels:  channels ?? [NotificationChannel.IN_APP, NotificationChannel.PUSH],
            priority:  NotificationPriority.LOW,
            correlationId,
          }),
        ),
      );

      this.logger.debug(`Batch progress: ${Math.min(i + BATCH_CHUNK_SIZE, userIds.length)} / ${userIds.length}`);
    }
  }

  // ─── LOW priority ─────────────────────────────────────────────────────────

  @ProcessJob(
    createQueueName(NOTIFICATION_QUEUE_LOW),
    { jobName: createJobName(NOTIFICATION_JOB.SEND) },
  )
  async processLowSend(
    job: ProcessingJob<SendNotificationJobPayload>,
  ): Promise<void> {
    await this.handleSend(job);
  }

  // ─── Shared handler ───────────────────────────────────────────────────────

  private async handleSend(
    job: ProcessingJob<SendNotificationJobPayload>,
  ): Promise<void> {
    const { notificationId, userId, channels, idempotencyKey } = job.payload;

    this.logger.debug(`Dispatching: notificationId=${notificationId} userId=${userId}`);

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
