import {
  BaseJob,
  createQueueName,
  createJobName,
} from '../../../infrastructures/queue';
import { AUTH_QUEUE } from '../auth.constants';

const QUEUE = createQueueName(AUTH_QUEUE.name);

// ─── Send Welcome Email Job ───────────────────────────────────────────────────

export interface SendWelcomeEmailPayload {
  userId: string;
  email: string;
  firstName: string;
}

export class SendWelcomeEmailJob extends BaseJob<SendWelcomeEmailPayload> {
  static readonly QUEUE = QUEUE;
  static readonly JOB = createJobName(AUTH_QUEUE.jobs.sendWelcomeEmail);

  constructor(payload: SendWelcomeEmailPayload) {
    super({
      queueName: SendWelcomeEmailJob.QUEUE,
      jobName: SendWelcomeEmailJob.JOB,
      payload,
      options: {
        maxAttempts: 3,
        backoff: {
          strategy: 'exponential',
          baseDelayMs: 2000,
          maxDelayMs: 30_000,
        },
      },
    });
  }
}

// ─── Cleanup Sessions Job ─────────────────────────────────────────────────────

export interface CleanupSessionsPayload {
  olderThanDays: number;
}

export class CleanupSessionsJob extends BaseJob<CleanupSessionsPayload> {
  static readonly QUEUE = QUEUE;
  static readonly JOB = createJobName(AUTH_QUEUE.jobs.cleanupSessions);

  constructor(payload: CleanupSessionsPayload = { olderThanDays: 30 }) {
    super({
      queueName: CleanupSessionsJob.QUEUE,
      jobName: CleanupSessionsJob.JOB,
      payload,
      options: { maxAttempts: 2 },
    });
  }
}

// ─── Cleanup Tokens Job ───────────────────────────────────────────────────────

export class CleanupTokensJob extends BaseJob<Record<never, never>> {
  static readonly QUEUE = QUEUE;
  static readonly JOB = createJobName(AUTH_QUEUE.jobs.cleanupTokens);

  constructor() {
    super({
      queueName: CleanupTokensJob.QUEUE,
      jobName: CleanupTokensJob.JOB,
      payload: {},
      options: { maxAttempts: 2 },
    });
  }
}
