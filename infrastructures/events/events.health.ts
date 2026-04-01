import { Injectable } from '@nestjs/common';
import {
  HealthIndicator,
  HealthIndicatorResult,
  HealthCheckError,
} from '@nestjs/terminus';
import { EventsService }              from './events.service';
import { EventsMetrics }              from './events.metrics';
import { CircuitBreakerMiddleware }   from './circuit-breaker.middleware';
import { InProcessDeduplicationStore } from './events.dedup';

export interface EventBusHealthOptions {
  /**
   * Minimum number of registered subscriptions before marking healthy.
   * Set to 0 to disable this check.
   * @default 0
   */
  minSubscriptions?: number;

  /**
   * Maximum allowed dedup store size before warning.
   * @default 8000
   */
  maxDedupStoreSize?: number;
}

@Injectable()
export class EventBusHealthIndicator extends HealthIndicator {
  constructor(
    private readonly eventsService:   EventsService,
    private readonly metrics?:        EventsMetrics,
    private readonly circuitBreaker?: CircuitBreakerMiddleware,
    private readonly dedupStore?:     InProcessDeduplicationStore,
  ) {
    super();
  }

  async isHealthy(
    key:     string,
    options: EventBusHealthOptions = {},
  ): Promise<HealthIndicatorResult> {
    const details: Record<string, unknown> = {};
    const minSubs = options.minSubscriptions ?? 0;

    // ── Check 1: Subscription count ───────────────────────────────────────

    const subscriptionCount = this.eventsService.listSubscriptions().length;
    details['subscriptionCount'] = subscriptionCount;

    if (minSubs > 0 && subscriptionCount < minSubs) {
      throw new HealthCheckError(
        'Event bus health check failed',
        this.getStatus(key, false, {
          reason: `Only ${subscriptionCount} subscriptions registered (min: ${minSubs}). @OnEvent handlers may not have been discovered.`,
          ...details,
        }),
      );
    }

    // ── Check 2: Circuit breaker states ───────────────────────────────────

    if (this.circuitBreaker) {
      const snapshot     = this.circuitBreaker.getSnapshot();
      const openCircuits = Object.entries(snapshot)
        .filter(([, v]) => v.state === 'OPEN')
        .map(([name]) => name);

      details['circuits'] = snapshot;

      if (openCircuits.length > 0) {
        throw new HealthCheckError(
          'Event bus health check failed',
          this.getStatus(key, false, {
            reason: `${openCircuits.length} circuit(s) are OPEN: ${openCircuits.join(', ')}`,
            ...details,
          }),
        );
      }
    }

    // ── Check 3: Dedup store capacity ─────────────────────────────────────

    if (this.dedupStore) {
      const storeSize = this.dedupStore.size();
      const maxSize   = options.maxDedupStoreSize ?? 8_000;
      details['dedupStoreSize'] = storeSize;

      if (storeSize > maxSize) {
        throw new HealthCheckError(
          'Event bus health check failed',
          this.getStatus(key, false, {
            reason: `Dedup store size ${storeSize} exceeds threshold ${maxSize}`,
            ...details,
          }),
        );
      }
    }

    // ── Check 4: Metrics snapshot (informational) ─────────────────────────

    if (this.metrics) {
      details['metrics'] = this.metrics.getSnapshot();
    }

    return this.getStatus(key, true, { reason: 'Healthy', ...details });
  }
}
