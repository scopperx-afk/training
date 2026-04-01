import { Injectable } from '@nestjs/common';
import {
  HealthIndicator,
  HealthIndicatorResult,
  HealthCheckError,
} from '@nestjs/terminus';
import { QueueService }  from './queue.service';
import { QueueMetrics }  from './queue.metrics';

export interface QueueHealthOptions {
  /**
   * Minimum registered worker count before marking healthy.
   * 
   * Set to 0 to disable this check.
   * @default 0
   */
  minWorkers?: number;

  /**
   * Max failed jobs across all queues before marking unhealthy.
   * @default Infinity (disabled)
   */
  maxFailedJobs?: number;

  /**
   * Marks unhealthy if any queue is currently paused.
   * @default false
   */
  failOnPausedQueues?: boolean;
}

@Injectable()
export class QueueHealthIndicator extends HealthIndicator {
  constructor(
    private readonly queueService: QueueService,
    private readonly metrics?:     QueueMetrics,
  ) {
    super();
  }

  async isHealthy(
    key:     string,
    options: QueueHealthOptions = {},
  ): Promise<HealthIndicatorResult> {
    const details: Record<string, unknown> = {};
    const minWorkers    = options.minWorkers    ?? 0;
    const maxFailed     = options.maxFailedJobs ?? Infinity;
    const failOnPaused  = options.failOnPausedQueues ?? false;

    // ── Check 1: Worker count ─────────────────────────────────────────────

    const workerCount = this.queueService.listWorkers().length;
    details['workerCount'] = workerCount;

    if (minWorkers > 0 && workerCount < minWorkers) {
      throw new HealthCheckError(
        'Queue health check failed',
        this.getStatus(key, false, {
          reason: `Only ${workerCount} workers registered (min: ${minWorkers}). @ProcessJob handlers may not have been discovered.`,
          ...details,
        }),
      );
    }

    // ── Check 2: Failed job threshold ─────────────────────────────────────

    const snapshot = await this.queueService.getHealthSnapshot();
    const totalFailed = snapshot.queues.reduce((sum, q) => sum + q.failed, 0);
    details['totalFailed']   = totalFailed;
    details['queueCount']    = snapshot.queues.length;
    details['pausedQueues']  = snapshot.pausedQueues;

    if (totalFailed > maxFailed) {
      throw new HealthCheckError(
        'Queue health check failed',
        this.getStatus(key, false, {
          reason: `Failed job count ${totalFailed} exceeds threshold ${maxFailed}`,
          ...details,
        }),
      );
    }

    // ── Check 3: Paused queues ────────────────────────────────────────────

    if (failOnPaused && snapshot.pausedQueues.length > 0) {
      throw new HealthCheckError(
        'Queue health check failed',
        this.getStatus(key, false, {
          reason: `${snapshot.pausedQueues.length} queue(s) are paused: ${snapshot.pausedQueues.join(', ')}`,
          ...details,
        }),
      );
    }

    // ── Optional: metrics snapshot ────────────────────────────────────────

    if (this.metrics) {
      details['metrics'] = this.metrics.getSnapshot();
    }

    return this.getStatus(key, true, details);
  }
}
