/**
 * notification-outbox.processor.ts
 *
 * Polls the outbox collection every OUTBOX_POLL_INTERVAL_MS and enqueues
 * delivery jobs for unprocessed rows.
 *
 * Guarantees at-least-once delivery:
 *   Even if the process crashes between notification.create() and queue.add(),
 *   the outbox row survives and is picked up on restart.
 *
 * De-duplication:
 *   Each delivery job carries an idempotencyKey. NotificationIdempotencyService
 *   performs a Redis SET NX before each channel send — preventing duplicates
 *   from concurrent poll cycles.
 *
 * BUG FIX (original code):
 *   The original called `outboxRepo.incrementAttempt(id, false)` on failure,
 *   always passing `false` for the `failed` parameter. This meant failedAt was
 *   NEVER set regardless of how many times a row failed, so exhausted rows kept
 *   looping forever. The new signature passes the current attempt count; the
 *   repository computes exhaustion internally and sets failedAt automatically.
 *
 * Concurrency guard:
 *   A `running` flag prevents overlapping poll sweeps (e.g. if a sweep takes
 *   longer than the interval). The poller uses unref'd setTimeout chains
 *   (not setInterval) so the process can exit cleanly.
 */

import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
  Inject,
}                                         from '@nestjs/common';
import { QueueService }                   from '../../../queue/queue.service';
import { BaseJob }                        from '../../../queue/base-job';
import { createQueueName, createJobName } from '../../../queue/queue.utils';
import { JobPriorityLevel }               from '../../../queue/queue.types';
import { NotificationOutboxRepository }   from './notification-outbox.repository';
import { INotificationRepository }
  from '../../domain/interfaces/notification.repository.interface';
import { NOTIFICATION_REPOSITORY }
  from '../../shared/constants/notification.constants';
import {
  OUTBOX_POLL_INTERVAL_MS,
  OUTBOX_BATCH_SIZE,
  NOTIFICATION_JOB,
}                                         from '../../shared/constants/notification.constants';
import { DispatchNotificationDto }        from '../../application/dto/dispatch-notification.dto';
import {
  NotificationPriority,
  PRIORITY_QUEUE_MAP,
  PRIORITY_JOB_LEVEL_MAP,
}                                         from '../../domain/enums/notification-priority.enum';
import { NOTIFICATION_QUEUE_MEDIUM }
  from '../../shared/constants/notification.constants';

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
    this.logger.log(`Outbox poller started — interval: ${OUTBOX_POLL_INTERVAL_MS}ms`);
  }

  onApplicationShutdown(): void {
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    this.logger.log('Outbox poller stopped');
  }

  // ─── Poll loop ────────────────────────────────────────────────────────────

  private scheduleNext(): void {
    this.pollTimer = setTimeout(async () => {
      await this.poll();
      this.scheduleNext();   // chain — not setInterval, so we never overlap
    }, OUTBOX_POLL_INTERVAL_MS);

    // Allow process to exit even if the timer is pending
    this.pollTimer.unref?.();
  }

  private async poll(): Promise<void> {
    if (this.running) return;   // guard against overlapping sweeps
    this.running = true;

    try {
      const pending = await this.outboxRepo.findPending(OUTBOX_BATCH_SIZE);
      if (pending.length === 0) return;

      this.logger.debug(`Outbox sweep: ${pending.length} pending row(s)`);

      // Sequential — avoids DB/queue thundering-herd on large batches
      for (const row of pending) {
        await this.processRow(row.id, row.notificationId, row.attempts);
      }
    } catch (err) {
      this.logger.error(`Outbox poll failed: ${String(err)}`);
    } finally {
      this.running = false;
    }
  }

  // ─── Per-row processing ───────────────────────────────────────────────────

  private async processRow(
    outboxId:       string,
    notificationId: string,
    attempts:       number,
  ): Promise<void> {
    try {
      const notification = await this.notifRepo.findById(notificationId);

      if (!notification) {
        // Notification was deleted (archived) after the outbox row was written
        await this.outboxRepo.markProcessed(outboxId);
        this.logger.debug(`Outbox row ${outboxId}: notification ${notificationId} not found — skipping`);
        return;
      }

      const priority  = notification.priority as NotificationPriority;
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
          options:   { priority: jobLevel, maxAttempts: 3 },
        }),
      );

      // Mark processed only after successful enqueue
      await this.outboxRepo.markProcessed(outboxId);
      this.logger.debug(`Outbox → queue: ${notificationId} (${priority})`);
    } catch (err) {
      this.logger.warn(`Outbox row ${outboxId} failed (attempt ${attempts + 1}): ${String(err)}`);

      // BUG FIX: pass current attempts — repository sets failedAt when exhausted
      await this.outboxRepo.incrementAttempt(outboxId, attempts).catch((innerErr) => {
        this.logger.error(`Failed to increment outbox attempt for ${outboxId}: ${String(innerErr)}`);
      });
    }
  }
}
