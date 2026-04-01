import { Injectable } from '@nestjs/common';
import { QueueService } from '../../../infrastructures/queue';
import { LoggerService } from '../../../infrastructures/logger';
import {
  SendWelcomeEmailJob,
  SendWelcomeEmailPayload,
  CleanupSessionsJob,
  CleanupTokensJob,
} from '../events/auth.jobs';

@Injectable()
export class AuthQueueService {
  private readonly log: ReturnType<LoggerService['child']>;

  constructor(
    private readonly queue: QueueService,
    private readonly logger: LoggerService,
  ) {
    this.log = logger.child('AuthQueueService');
  }

  async enqueueWelcomeEmail(payload: SendWelcomeEmailPayload): Promise<void> {
    try {
      await this.queue.add(new SendWelcomeEmailJob(payload));
      this.log.debug('Welcome email job enqueued', { userId: payload.userId });
    } catch (err) {
      this.log.error('Failed to enqueue welcome email', err, {
        userId: payload.userId,
      });
    }
  }

  async enqueueCleanupSessions(olderThanDays = 30): Promise<void> {
    await this.queue.add(new CleanupSessionsJob({ olderThanDays }));
  }

  async enqueueCleanupTokens(): Promise<void> {
    await this.queue.add(new CleanupTokensJob());
  }
}
