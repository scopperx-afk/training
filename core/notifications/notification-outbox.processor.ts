/**
 * notification-outbox.processor.ts
 *
 * Polls the outbox table every OUTBOX_POLL_INTERVAL_MS and enqueues
 * delivery jobs for unprocessed rows.
 *
 * Guarantees: even if the process crashes between notification.create()
 * and queue.add(), the outbox row survives and gets picked up on restart.
 *
 * De-duplication: the queue job carries an idempotencyKey generated
 * from (notificationId + channel + userId) — downstream delivery
 * checks Redis NX before sending.
 */

import {
  Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown,
  Inject,
} from '@nestjs/common';
import { QueueService }                   from '../../../queue/queue.service';
import { BaseJob }                        from '../../../queue/base-job';
import { createQueueName, createJobName } from '../../../queue/queue.utils';
import { JobPriorityLevel }               from '../../../queue/queue.types';
import { NotificationOutboxRepository }   from './notification-outbox.repository';
import { INotificationRepository }        from '../../domain/interfaces/notification.repository.interface';
import { NOTIFICATION_REPOSITORY }        from '../../shared/constants/notification.constants';
import {
  OUTBOX_POLL_INTERVAL_MS,
  OUTBOX_BATCH_SIZE,
  NOTIFICATION_QUEUE_HIGH,
  NOTIFICATION_QUEUE_MEDIUM,
  NOTIFICATION_QUEUE_LOW,
  NOTIFICATION_JOB,
} from '../../shared/constants/notification.constants';
import { DispatchNotificationDto }        from '../../application/dto/dispatch-notification.dto';
import { NotificationPriority, PRIORITY_QUEUE_MAP, PRIORITY_JOB_LEVEL_MAP }
  from '../../domain/enums/notification-priority.enum';

@Injectable()
export class NotificationOutboxProcessor
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger   = new Logger(NotificationOutboxProcessor.name);
  private pollTimer: NodeJS.Timeout | null = null;
  private running   = false;

  constructor(
    private readonly outboxRepo: NotificationOutboxRepository,
    @Inject(NOTIFICATION_REPOSITORY)
    private readonly notifRepo: INotificationRepository,
    private readonly queue: QueueService,
  ) {}

  onApplicationBootstrap(): void {
    this.scheduleNext();
    this.logger.log(`Outbox poller started (interval: ${OUTBOX_POLL_INTERVAL_MS}ms)`);
  }

  onApplicationShutdown(): void {
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    this.logger.log('Outbox poller stopped');
  }

  // ─── Poll ─────────────────────────────────────────────────────────────────

  private scheduleNext(): void {
    this.pollTimer = setTimeout(async () => {
      await this.poll();
      this.scheduleNext();
    }, OUTBOX_POLL_INTERVAL_MS);

    this.pollTimer.unref?.();   // don't prevent process exit
  }

  private async poll(): Promise<void> {
    if (this.running) return;   // skip if previous sweep is still going
    this.running = true;

    try {
      const pending = await this.outboxRepo.findPending(OUTBOX_BATCH_SIZE);
      if (pending.length === 0) return;

      this.logger.debug(`Outbox sweep: ${pending.length} pending row(s)`);

      for (const outboxRow of pending) {
        await this.processRow(outboxRow.id, outboxRow.notificationId);
      }
    } catch (err) {
      this.logger.error(`Outbox poll failed: ${String(err)}`);
    } finally {
      this.running = false;
    }
  }

  private async processRow(
    outboxId:       string,
    notificationId: string,
  ): Promise<void> {
    try {
      const notification = await this.notifRepo.findById(notificationId);
      if (!notification) {
        // Notification was deleted — mark processed to stop retrying
        await this.outboxRepo.markProcessed(outboxId);
        return;
      }

      const priority = notification.priority as NotificationPriority;
      const queueName = PRIORITY_QUEUE_MAP[priority] ?? NOTIFICATION_QUEUE_MEDIUM;
      const jobLevel  = PRIORITY_JOB_LEVEL_MAP[priority] ?? JobPriorityLevel.NORMAL;

      const payload: DispatchNotificationDto = {
        notificationId: notification.id,
        userId:         notification.userId,
        channels:       notification.channels,
        idempotencyKey: notification.idempotencyKey,
      };

      await this.queue.add(
        new BaseJob<DispatchNotificationDto>({
          queueName: createQueueName(queueName) as ReturnType<typeof createQueueName>,
          jobName:   createJobName(NOTIFICATION_JOB.SEND) as ReturnType<typeof createJobName>,
          payload,
          options: { priority: jobLevel, maxAttempts: 3 },
        }),
      );

      await this.outboxRepo.markProcessed(outboxId);

      this.logger.debug(`Outbox → queue: ${notificationId} (${priority})`);
    } catch (err) {
      this.logger.warn(`Outbox row ${outboxId} failed: ${String(err)}`);
      await this.outboxRepo.incrementAttempt(outboxId, false);
    }
  }
}
