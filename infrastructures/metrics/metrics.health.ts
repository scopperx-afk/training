// src/infrastructure/metrics/metrics.health.ts
import { Injectable, Optional } from '@nestjs/common';
import {
  HealthCheckError,
  HealthIndicator,
  HealthIndicatorResult,
} from '@nestjs/terminus';
import { MetricsAdapter } from './metrics.adapter';

/**
 * MetricsHealthIndicator
 * 
 *
 * Reports whether the metrics backend is reachable.
 * Registered in AppHealthModule alongside other indicators.
 *
 * Returns `degraded` (not unhealthy) when MetricsAdapter is not wired —
 * a missing metrics backend should never take down the entire health check.
 */
@Injectable()
export class MetricsHealthIndicator extends HealthIndicator {
  constructor(@Optional() private readonly adapter: MetricsAdapter) {
    super();
  }

  async check(): Promise<HealthIndicatorResult> {
    const key = 'metrics';

    if (!this.adapter) {
      return this.getStatus(key, true, {
        status: 'degraded',
        note:   'MetricsAdapter not wired',
      });
    }

    const healthy = await this.adapter.isHealthy();

    if (healthy) {
      return this.getStatus(key, true);
    }

    throw new HealthCheckError(
      'Metrics adapter health check failed',
      this.getStatus(key, false),
    );
  }
}
