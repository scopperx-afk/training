
import { Injectable } from '@nestjs/common';
import { HealthIndicator, HealthIndicatorResult, HealthCheckError } from '@nestjs/terminus';
import { RedisService } from './redis.service';

export interface RedisHealthOptions {
  latencyThresholdMs?: number;
}

@Injectable()
export class RedisHealthIndicator extends HealthIndicator {
  constructor(private readonly redis: RedisService) { super(); }

  async isHealthy(key: string, options: RedisHealthOptions = {}): Promise<HealthIndicatorResult> {
    const threshold = options.latencyThresholdMs ?? 200;
    const snap      = await this.redis.getHealthSnapshot();
    const details   = {
      connectionState: snap.connectionState,
      reconnectCount:  snap.reconnectCount,
      errorCount:      snap.errorCount,
      connectedAt:     snap.connectedAt,
    };

    if (snap.status === 'unavailable') {
      throw new HealthCheckError('Redis unavailable',
        this.getStatus(key, false, { reason: `Connection state: ${snap.connectionState}`, ...details }));
    }

    if (snap.pingMs !== undefined && snap.pingMs > threshold) {
      throw new HealthCheckError('Redis latency too high',
        this.getStatus(key, false, { reason: `Ping ${snap.pingMs}ms > threshold ${threshold}ms`, pingMs: snap.pingMs, ...details }));
    }

    if (snap.status === 'degraded') {
      throw new HealthCheckError('Redis degraded',
        this.getStatus(key, false, { reason: 'Connection degraded', ...details }));
    }

    return this.getStatus(key, true, { pingMs: snap.pingMs, ...details });
  }
}
