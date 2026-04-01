import { Injectable } from '@nestjs/common';
import { RedisService } from '../../../infrastructures/redis';
import { PrismaService } from '../../prisma';
import { LoggerService } from '../../../infrastructures/logger';
import {
  AUTH_CACHE_KEYS,
  AUTH_CACHE_TTL,
  BRUTE_FORCE,
} from '../auth.constants';
import { SecurityCheckResult } from '../auth.types';
import {
  AccountLockedException,
  BruteForceDetectedException,
} from '../auth.errors';

@Injectable()
export class SecurityService {
  private readonly log: ReturnType<LoggerService['child']>;

  constructor(
    private readonly redis: RedisService,
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {
    this.log = logger.child('SecurityService');
  }

  // ─── Pre-login Check ──────────────────────────────────────────────────────

  async assertLoginAllowed(userId: string, ip: string): Promise<void> {
    // Check account lock
    const lockData = await this.redis.get(
      AUTH_CACHE_KEYS.accountLocked(userId),
    );
    if (lockData) {
      const lock = JSON.parse(lockData) as { until: string };
      throw new AccountLockedException(lock.until);
    }

    // Check brute force on IP
    const ipCount = await this.redis.get(AUTH_CACHE_KEYS.bruteForceIp(ip));
    if (ipCount && parseInt(ipCount, 10) >= BRUTE_FORCE.maxAttemptsPerIp) {
      this.log.warn('Brute force detected by IP', { ip, count: ipCount });
      throw new BruteForceDetectedException();
    }
  }

  // ─── Record Failed Attempt ────────────────────────────────────────────────

  async recordFailedAttempt(userId: string, ip: string): Promise<void> {
    await Promise.all([
      this.incrementCounter(
        AUTH_CACHE_KEYS.bruteForceUser(userId),
        BRUTE_FORCE.windowSeconds,
      ),
      this.incrementCounter(
        AUTH_CACHE_KEYS.bruteForceIp(ip),
        BRUTE_FORCE.windowSeconds,
      ),
    ]);

    const userCount = parseInt(
      (await this.redis.get(AUTH_CACHE_KEYS.bruteForceUser(userId))) ?? '0',
      10,
    );

    if (userCount >= BRUTE_FORCE.maxAttemptsPerUser) {
      await this.lockAccount(userId, 'Too many failed login attempts');
    }
  }

  // ─── Clear on Success ─────────────────────────────────────────────────────

  async clearFailedAttempts(userId: string, ip: string): Promise<void> {
    await Promise.all([
      this.redis.del(AUTH_CACHE_KEYS.bruteForceUser(userId)),
      this.redis.del(AUTH_CACHE_KEYS.bruteForceIp(ip)),
    ]);
  }

  // ─── Account Lock ─────────────────────────────────────────────────────────

  async lockAccount(userId: string, reason: string): Promise<void> {
    const until = new Date(
      Date.now() + BRUTE_FORCE.lockDurationSeconds * 1000,
    ).toISOString();

    await this.redis.set(
      AUTH_CACHE_KEYS.accountLocked(userId),
      JSON.stringify({ reason, until }),
      { ttlSeconds: BRUTE_FORCE.lockDurationSeconds },
    );

    this.log.warn('Account locked', { userId, reason, until });
  }

  async unlockAccount(userId: string): Promise<void> {
    await Promise.all([
      this.redis.del(AUTH_CACHE_KEYS.accountLocked(userId)),
      this.redis.del(AUTH_CACHE_KEYS.bruteForceUser(userId)),
    ]);

    this.log.info('Account unlocked', { userId });
  }

  async isAccountLocked(
    userId: string,
  ): Promise<{ locked: boolean; until?: string }> {
    const raw = await this.redis.get(AUTH_CACHE_KEYS.accountLocked(userId));
    if (!raw) return { locked: false };

    const data = JSON.parse(raw) as { until: string };
    return { locked: true, until: data.until };
  }

  // ─── Login Attempt Log ────────────────────────────────────────────────────

  async logLoginAttempt(
    userId: string,
    success: boolean,
    ip?: string,
    deviceId?: string,
    userAgent?: string,
  ): Promise<void> {
    await this.prisma.login_attempts.create({
      data: {
        user_id: userId,
        success,
        ip_address: ip,
        device_serial: deviceId,
        user_agent: userAgent,
      },
    });
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────

  private async incrementCounter(
    key: string,
    windowSeconds: number,
  ): Promise<number> {
    const current = await this.redis.get(key);
    const next = parseInt(current ?? '0', 10) + 1;
    await this.redis.set(key, String(next), { ttlSeconds: windowSeconds });
    return next;
  }
}
