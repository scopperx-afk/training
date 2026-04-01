// src/users/services/users.metrics.ts
import { Injectable, Logger, Optional } from '@nestjs/common';
import { MetricsAdapter } from '../../infrastructures/metrics/metrics.adapter';

/**
 * UsersMetrics
 *
 * Thin domain wrapper over MetricsAdapter for the users domain.
 * All counters and histograms are scoped under the `users.*` namespace.
 *
 * Injected with `@Optional()` — degrades to a no-op if MetricsModule
 * is not wired (local dev, unit tests). Never throws.
 *
 * Consumers (UsersService, UserWorkService, UserCacheService) call
 * these methods fire-and-forget — metrics must never block a write path.
 */
@Injectable()
export class UsersMetrics {
  private readonly logger = new Logger(UsersMetrics.name);
  private readonly available: boolean;

  constructor(@Optional() private readonly metrics: MetricsAdapter) {
    this.available = !!metrics;

    if (!this.available) {
      this.logger.warn(
        'MetricsAdapter not available — UsersMetrics running in no-op mode',
      );
    }
  }

  // ── User lifecycle ────────────────────────────────────────────────────────

  recordUserCreated(): void {
    this.inc('users.created.total');
  }

  recordProfileUpdated(): void {
    this.inc('users.profile.updated.total');
  }

  recordEmailChanged(): void {
    this.inc('users.email.changed.total');
  }

  recordPhoneChanged(): void {
    this.inc('users.phone.changed.total');
  }

  recordProfilePictureUpdated(): void {
    this.inc('users.profile_picture.updated.total');
  }

  // ── Work ──────────────────────────────────────────────────────────────────

  recordWorkCreated(): void {
    this.inc('users.work.created.total');
  }

  recordWorkUpdated(): void {
    this.inc('users.work.updated.total');
  }

  recordWorkDeleted(): void {
    this.inc('users.work.deleted.total');
  }

  // ── Education ─────────────────────────────────────────────────────────────

  recordEducationCreated(): void {
    this.inc('users.education.created.total');
  }

  recordEducationUpdated(): void {
    this.inc('users.education.updated.total');
  }

  recordEducationDeleted(): void {
    this.inc('users.education.deleted.total');
  }

  // ── Cache ─────────────────────────────────────────────────────────────────

  /**
   * @param cacheKey — the logical cache key type, e.g. 'me', 'safe', 'byEmail'
   */
  recordCacheHit(cacheKey: CacheKeyType): void {
    this.inc('users.cache.hit.total', { key: cacheKey });
  }

  recordCacheMiss(cacheKey: CacheKeyType): void {
    this.inc('users.cache.miss.total', { key: cacheKey });
  }

  recordCacheInvalidation(userId: string, keyCount: number): void {
    this.inc('users.cache.invalidated.total', { count: String(keyCount) });
    this.logger.debug(
      `Cache invalidated for user=${userId} (${keyCount} keys)`,
    );
  }

  // ── Queue ─────────────────────────────────────────────────────────────────

  recordJobDispatched(jobName: string): void {
    this.inc('users.queue.dispatched.total', { job: jobName });
  }

  recordJobDispatchFailed(jobName: string): void {
    this.inc('users.queue.dispatch_failed.total', { job: jobName });
  }

  // ── Private ───────────────────────────────────────────────────────────────

  private inc(metric: string, labels?: Record<string, string>): void {
    if (!this.available) return;

    try {
      this.metrics.increment(metric, 1, labels);
    } catch (err) {
      this.logger.warn(`Metrics record failed for ${metric}: ${String(err)}`);
    }
  }
}

// ─── Types ────────────────────────────────────────────────────────────────────

/**
 * Valid logical cache key types for users domain.
 * Using a union type instead of raw string prevents typos at call sites.
 */
export type CacheKeyType = 'me' | 'safe' | 'byEmail' | 'byUsername';
