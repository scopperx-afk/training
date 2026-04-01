// src/users/health/users-health.indicator.ts
import { Injectable } from '@nestjs/common';
import {
  HealthCheckError,
  HealthIndicator,
  HealthIndicatorResult,
} from '@nestjs/terminus';
import { UserCacheService } from './services/user-cache.service';
import { UserQueueService } from './services/user-queue.service';

/**
 * UsersHealthIndicator
 *
 * Reports the operational status of the users domain's infrastructure
 * dependencies: cache and queue.
 *
 * This is a standard NestJS Terminus HealthIndicator.
 * Register it in the app-level HealthModule, NOT as a standalone controller.
 *
 * Usage in AppHealthController:
 * ```ts
 * @Get()
 * @HealthCheck()
 * check() {
 *   return this.health.check([
 *     () => this.usersHealth.checkCache(),
 *     () => this.usersHealth.checkQueue(),
 *   ]);
 * }
 * ```
 *
 * Why NOT a standalone /health/users controller:
 * - Infrastructure health (DB, Redis, BullMQ) is already covered by the
 *   infrastructure modules' own health endpoints.
 * - Duplicating that at the domain level creates two sources of truth.
 * - Terminus aggregates all indicators into a single /health response —
 *   that is the only correct place for health reporting.
 */
@Injectable()
export class UsersHealthIndicator extends HealthIndicator {
  constructor(
    private readonly cacheService: UserCacheService,
    private readonly queueService: UserQueueService,
  ) {
    super();
  }

  /**
   * Checks whether the cache layer is responding.
   * Returns a degraded (not unhealthy) state if CacheAdapter is not wired.
   */
  async checkCache(): Promise<HealthIndicatorResult> {
    const key = 'users.cache';

    if (!this.cacheService.isAvailable()) {
      return this.getStatus(key, true, {
        status: 'degraded',
        note: 'CacheAdapter not wired — running in pass-through mode',
      });
    }

    const ok = await this.cacheService.ping();

    if (ok) {
      return this.getStatus(key, true);
    }

    throw new HealthCheckError(
      'Users cache health check failed',
      this.getStatus(key, false, { error: 'ping returned false' }),
    );
  }

  /**
   * Checks whether the queue is accepting jobs.
   * Degraded (not unhealthy) if QueueAdapter is not wired.
   */
  async checkQueue(): Promise<HealthIndicatorResult> {
    const key = 'users.queue';

    if (!this.queueService.isAvailable()) {
      return this.getStatus(key, true, {
        status: 'degraded',
        note: 'QueueAdapter not wired — running in no-op mode',
      });
    }

    const ok = await this.queueService.ping();

    if (ok) {
      return this.getStatus(key, true);
    }

    throw new HealthCheckError(
      'Users queue health check failed',
      this.getStatus(key, false, { error: 'ping returned false' }),
    );
  }
}
