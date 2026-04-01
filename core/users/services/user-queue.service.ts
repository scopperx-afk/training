// src/core/users/services/user-queue.service.ts
import { Injectable, Logger, Optional } from '@nestjs/common';
import {
  USER_QUEUE_JOBS,
  EmailVerificationJobPayload,
  PhoneVerificationJobPayload,
  WelcomeJobPayload,
} from '../user-jobs.constants';
import {
  QueueService,
  BaseJob,
  createQueueName,
  createJobName,
} from '../../../infrastructures/queue';

// إنشاء اسم الصف الموحد لطلبات المستخدمين
const USERS_QUEUE = createQueueName('users', 'jobs');

@Injectable()
export class UserQueueService {
  private readonly logger = new Logger(UserQueueService.name);
  private readonly available: boolean;

  constructor(@Optional() private readonly queue: QueueService) {
    this.available = !!queue;

    if (!this.available) {
      this.logger.warn(
        'QueueService not available — UserQueueService running in no-op mode. ' +
          'Welcome emails and verification jobs will not be dispatched.',
      );
    }
  }

  // ── Job dispatchers ────────────────────────────────────────────────────────

  async enqueueWelcome(payload: WelcomeJobPayload): Promise<void> {
    await this.dispatch(USER_QUEUE_JOBS.WELCOME, payload);
  }

  async enqueueEmailVerification(
    payload: EmailVerificationJobPayload,
  ): Promise<void> {
    await this.dispatch(USER_QUEUE_JOBS.EMAIL_VERIFICATION, payload, {
      delay: 0,
    });
  }

  async enqueuePhoneVerification(
    payload: PhoneVerificationJobPayload,
  ): Promise<void> {
    await this.dispatch(USER_QUEUE_JOBS.PHONE_VERIFICATION, payload);
  }

  // ── Private ────────────────────────────────────────────────────────────────

  private async dispatch(
    jobName: string,
    payload: unknown,
    options?: { delay?: number },
  ): Promise<void> {
    if (!this.available) {
      this.logger.warn(`Queue unavailable — skipped job dispatch: ${jobName}`);
      return;
    }

    try {
      const job = new BaseJob({
        queueName: USERS_QUEUE,
        jobName: createJobName(jobName),
        payload,
        options: {
          delayMs: options?.delay,
        },
      });
      await this.queue.add(job);
      this.logger.debug(`Job dispatched: ${jobName}`);
    } catch (err) {
      // Queue failure must never block a write path
      this.logger.error(
        `Failed to dispatch job ${jobName}: ${String(err)}`,
        err instanceof Error ? err.stack : undefined,
      );
    }
  }

  // ── Health probes (used by UsersHealthIndicator) ───────────────────────────

  isAvailable(): boolean {
    return this.available;
  }

  async ping(): Promise<boolean> {
    if (!this.available) return false;

    try {
      const snapshot = await this.queue.getHealthSnapshot();
      // نعتبر أن الصحة جيدة إذا كان هناك صف واحد على الأقل
      return snapshot.queues.length > 0;
    } catch {
      return false;
    }
  }
}
