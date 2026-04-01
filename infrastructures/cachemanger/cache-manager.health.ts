import { Injectable }               from '@nestjs/common';
import {
  HealthIndicator,
  HealthIndicatorResult,
  HealthCheckError,
}                                   from '@nestjs/terminus';

import { CacheManagerService }      from './cache-manager.service';
import { RedisHealthIndicator }     from './redis/redis.health';
import { RedisService }             from './redis/redis.service';

@Injectable()
export class CacheManagerHealthIndicator extends HealthIndicator {
  constructor(
    private readonly cacheManager: CacheManagerService,
    private readonly redisHealth:  RedisHealthIndicator,
    private readonly redis:        RedisService,
  ) {
    super();
  }

  async isHealthy(key: string): Promise<HealthIndicatorResult> {
    const snap = await this.cacheManager.getHealthSnapshot();

    const isUp = snap.status === 'healthy';

    const details = {
      cacheStatus:   snap.status,
      adapterName:   snap.adapterName,
      circuitBreaker: snap.circuitBreaker?.state ?? 'N/A',
      l1Keys:        snap.layers?.L1?.totalKeys ?? snap.stats?.totalKeys ?? 0,
      l1Hits:        snap.layers?.L1?.hits       ?? snap.stats?.hits      ?? 0,
      l1Misses:      snap.layers?.L1?.misses      ?? snap.stats?.misses    ?? 0,
    };

    if (!isUp) {
      throw new HealthCheckError(
        'CacheManager unhealthy',
        this.getStatus(key, false, details),
      );
    }

    return this.getStatus(key, true, details);
  }
}
