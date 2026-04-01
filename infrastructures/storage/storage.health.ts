
import { Injectable } from '@nestjs/common';
import {
  HealthIndicator,
  HealthIndicatorResult,
  HealthCheckError,
} from '@nestjs/terminus';
import { StorageService } from './storage.service';

export interface StorageHealthOptions {
  latencyThresholdMs?: number;
}

@Injectable()
export class StorageHealthIndicator extends HealthIndicator {
  constructor(private readonly storageService: StorageService) {
    super();
  }

  async isHealthy(
    key:     string,
    options: StorageHealthOptions = {},
  ): Promise<HealthIndicatorResult> {
    const threshold = options.latencyThresholdMs ?? 2_000;
    const snap = await this.storageService.getHealthSnapshot();

    const details: Record<string, unknown> = {
      bucket:    snap.bucket,
      endpoint:  snap.endpoint,
      pingMs:    snap.pingMs,
      uploads:   snap.stats.uploads,
      errors:    snap.stats.errors,
      capturedAt: snap.capturedAt,
    };

    if (snap.status === 'unavailable') {
      throw new HealthCheckError(
        'Storage unavailable',
        this.getStatus(key, false, { reason: 'Storage backend is unreachable.', ...details }),
      );
    }

    if (snap.pingMs !== undefined && snap.pingMs > threshold) {
      throw new HealthCheckError(
        'Storage latency too high',
        this.getStatus(key, false, {
          reason: `Ping ${snap.pingMs}ms exceeds threshold ${threshold}ms.`,
          ...details,
        }),
      );
    }

    if (snap.status === 'degraded') {
      throw new HealthCheckError(
        'Storage degraded',
        this.getStatus(key, false, { reason: 'Storage adapter reports degraded state.', ...details }),
      );
    }

    return this.getStatus(key, true, details);
  }
}
