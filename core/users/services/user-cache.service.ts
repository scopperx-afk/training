// src/core/users/services/user-cache.service.ts
import { Injectable, Logger, Optional } from '@nestjs/common';
import { CacheService } from '../../../infrastructures/cache/cache.service';
import { CacheKey } from '../../../infrastructures/cache/cache.types';
import { USER_CACHE_KEYS, USER_CACHE_TTL } from '../user-cache.constants';

@Injectable()
export class UserCacheService {
  private readonly logger = new Logger(UserCacheService.name);
  private readonly available: boolean;

  constructor(@Optional() private readonly cache: CacheService) {
    this.available = !!cache;

    if (!this.available) {
      this.logger.warn(
        'CacheService not available — UserCacheService running in pass-through mode',
      );
    }
  }

  // ── Reads ──────────────────────────────────────────────────────────────────

  async getMeProfile<T>(userId: string): Promise<T | null> {
    return this.get<T>(USER_CACHE_KEYS.me(userId));
  }

  async getSafeProfile<T>(userId: string): Promise<T | null> {
    return this.get<T>(USER_CACHE_KEYS.safe(userId));
  }

  async getByEmail<T>(email: string): Promise<T | null> {
    return this.get<T>(USER_CACHE_KEYS.byEmail(email));
  }

  async getByUsername<T>(username: string): Promise<T | null> {
    return this.get<T>(USER_CACHE_KEYS.byUsername(username));
  }

  // ── Writes ────────────────────────────────────────────────────────────────

  async setMeProfile(userId: string, value: unknown): Promise<void> {
    await this.set(
      USER_CACHE_KEYS.me(userId),
      value,
      USER_CACHE_TTL.ME_PROFILE,
    );
  }

  async setSafeProfile(userId: string, value: unknown): Promise<void> {
    await this.set(
      USER_CACHE_KEYS.safe(userId),
      value,
      USER_CACHE_TTL.SAFE_PROFILE,
    );
  }

  async setByEmail(email: string, value: unknown): Promise<void> {
    await this.set(
      USER_CACHE_KEYS.byEmail(email),
      value,
      USER_CACHE_TTL.BY_EMAIL,
    );
  }

  async setByUsername(username: string, value: unknown): Promise<void> {
    await this.set(
      USER_CACHE_KEYS.byUsername(username),
      value,
      USER_CACHE_TTL.BY_USERNAME,
    );
  }

  // ── Invalidation ──────────────────────────────────────────────────────────

  async invalidateUser(
    userId: string,
    email?: string,
    username?: string,
  ): Promise<void> {
    if (!this.available) return;

    const keys = USER_CACHE_KEYS.allForUser(userId);
    if (email) keys.push(USER_CACHE_KEYS.byEmail(email));
    if (username) keys.push(USER_CACHE_KEYS.byUsername(username));

    await Promise.all(
      keys.map((key) =>
        this.cache.delete(key as CacheKey).catch((err: unknown) => {
          this.logger.warn(
            `Cache delete failed for key=${key}: ${String(err)}`,
          );
        }),
      ),
    );

    this.logger.debug(
      `Cache invalidated for user=${userId} (${keys.length} keys)`,
    );
  }

  // ── Health probes ─────────────────────────────────────────────────────────

  isAvailable(): boolean {
    return this.available;
  }

  async ping(): Promise<boolean> {
    if (!this.available) return false;
    const key = 'users:health:ping' as CacheKey;
    try {
      await this.cache.set(key, '1', { ttlSeconds: 5 });
      const entry = await this.cache.get<string>(key);
      return entry === '1';
    } catch {
      return false;
    }
  }

  // ── Private ────────────────────────────────────────────────────────────────

  private async get<T>(key: string): Promise<T | null> {
    if (!this.available) return null;

    try {
      const entry = await this.cache.get<T>(key as CacheKey);
      return entry ?? null;
    } catch (err) {
      this.logger.warn(`Cache read failed for key=${key}: ${String(err)}`);
      return null;
    }
  }

  private async set(
    key: string,
    value: unknown,
    ttlSeconds: number,
  ): Promise<void> {
    if (!this.available) return;

    try {
      await this.cache.set(key as CacheKey, value, { ttlSeconds });
    } catch (err) {
      this.logger.warn(`Cache set failed for key=${key}: ${String(err)}`);
    }
  }
}
