import { Injectable } from '@nestjs/common';
import {
  HealthIndicator,
  HealthIndicatorResult,
  HealthCheckError,
} from '@nestjs/terminus';
import { RedisService } from '../../../infrastructures/redis';
import { PrismaService } from '../../prisma';
import { LoggerService } from '../../../infrastructures/logger';

@Injectable()
export class AuthHealthIndicator extends HealthIndicator {
  private readonly log: ReturnType<LoggerService['child']>;

  constructor(
    private readonly redis: RedisService,
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {
    super();
    this.log = logger.child('AuthHealthIndicator');
  }

  async isHealthy(key = 'auth'): Promise<HealthIndicatorResult> {
    const checks = await Promise.allSettled([
      this.checkRedis(),
      this.checkDatabase(),
    ]);

    const redisOk = checks[0].status === 'fulfilled';
    const dbOk = checks[1].status === 'fulfilled';
    const healthy = redisOk && dbOk;

    const result = this.getStatus(key, healthy, {
      redis: redisOk ? 'up' : 'down',
      database: dbOk ? 'up' : 'down',
    });

    if (!healthy)
      throw new HealthCheckError('Auth health check failed', result);

    return result;
  }

  private async checkRedis(): Promise<void> {
    await this.redis.set('auth:health:ping', '1', { ttlSeconds: 5 });
    const val = await this.redis.get('auth:health:ping');
    if (val !== '1') throw new Error('Redis ping failed');
  }

  private async checkDatabase(): Promise<void> {
    await this.prisma.$queryRaw`SELECT 1`;
  }
}
