import { Injectable } from '@nestjs/common';
import { CacheService } from '../../../infrastructures/cache';
import { buildCacheKey } from '../../../infrastructures/cache';
import { LoggerService } from '../../../infrastructures/logger';
import { AUTH_CACHE_KEYS, AUTH_CACHE_TTL } from '../auth.constants';
import { IRegistrationSession } from '../interfaces/auth.interface';
import { CacheKey } from '../../../infrastructures/cache/cache.types';
@Injectable()
export class AuthCacheService {
  private readonly log: ReturnType<LoggerService['child']>;

  constructor(
    private readonly cache: CacheService,
    private readonly logger: LoggerService,
  ) {
    this.log = logger.child('AuthCacheService');
  }

  // ─── Availability Checks ──────────────────────────────────────────────────

  async getEmailExists(email: string): Promise<boolean | null> {
    const result = await this.cache.get<boolean>(
      buildCacheKey(AUTH_CACHE_KEYS.emailExists(email)),
    );
    return result ?? null;
  }

  async setEmailExists(email: string, exists: boolean): Promise<void> {
    await this.cache.set(
      buildCacheKey(AUTH_CACHE_KEYS.emailExists(email)),
      exists,
      { ttlSeconds: AUTH_CACHE_TTL.availabilityCheck },
    );
  }

  async invalidateEmailExists(email: string): Promise<void> {
    await this.cache.delete(buildCacheKey(AUTH_CACHE_KEYS.emailExists(email)));
  }

  async getUsernameExists(username: string): Promise<boolean | null> {
    const result = await this.cache.get<boolean>(
      buildCacheKey(AUTH_CACHE_KEYS.usernameExists(username)),
    );
    return result ?? null;
  }

  async setUsernameExists(username: string, exists: boolean): Promise<void> {
    await this.cache.set(
      buildCacheKey(AUTH_CACHE_KEYS.usernameExists(username)),
      exists,
      { ttlSeconds: AUTH_CACHE_TTL.availabilityCheck },
    );
  }

  async invalidateUsernameExists(username: string): Promise<void> {
    await this.cache.delete(
      buildCacheKey(AUTH_CACHE_KEYS.usernameExists(username)),
    );
  }

  async getPhoneExists(phone: string): Promise<boolean | null> {
    const result = await this.cache.get<boolean>(
      buildCacheKey(AUTH_CACHE_KEYS.phoneExists(phone)),
    );
    return result ?? null;
  }

  async setPhoneExists(phone: string, exists: boolean): Promise<void> {
    await this.cache.set(
      buildCacheKey(AUTH_CACHE_KEYS.phoneExists(phone)),
      exists,
      { ttlSeconds: AUTH_CACHE_TTL.availabilityCheck },
    );
  }

  async invalidatePhoneExists(phone: string): Promise<void> {
    await this.cache.delete(buildCacheKey(AUTH_CACHE_KEYS.phoneExists(phone)));
  }

  // ─── User Cache (for JWT validation hot path) ─────────────────────────────

  async getCachedUser(userId: string): Promise<any | null> {
    const result = await this.cache.get<any>(
      buildCacheKey(AUTH_CACHE_KEYS.userById(userId)),
    );
    return result ?? null;
  }

  async setCachedUser(userId: string, user: any): Promise<void> {
    await this.cache.set(
      buildCacheKey(AUTH_CACHE_KEYS.userById(userId)),
      user,
      { ttlSeconds: AUTH_CACHE_TTL.userById, tags: [`user:${userId}`] as any },
    );
  }

  async invalidateUser(userId: string): Promise<void> {
    await this.cache.delete(buildCacheKey(AUTH_CACHE_KEYS.userById(userId)));
    await this.cache.delete(
      buildCacheKey(AUTH_CACHE_KEYS.userByIdentifier(userId)),
    );
  }

  async getCachedUserByIdentifier(identifier: string): Promise<any | null> {
    const result = await this.cache.get<any>(
      buildCacheKey(AUTH_CACHE_KEYS.userByIdentifier(identifier)),
    );
    return result ?? null;
  }

  async setCachedUserByIdentifier(
    identifier: string,
    user: any,
  ): Promise<void> {
    await this.cache.set(
      buildCacheKey(AUTH_CACHE_KEYS.userByIdentifier(identifier)),
      user,
      { ttlSeconds: AUTH_CACHE_TTL.userByIdentifier },
    );
  }

  async invalidateUserByIdentifier(identifier: string): Promise<void> {
    await this.cache.delete(
      buildCacheKey(AUTH_CACHE_KEYS.userByIdentifier(identifier)),
    );
  }

  // ─── Registration Session ─────────────────────────────────────────────────

  async getRegistrationSession(
    sessionId: string,
  ): Promise<IRegistrationSession | null> {
    const result = await this.cache.get<IRegistrationSession>(
      buildCacheKey(AUTH_CACHE_KEYS.registrationSession(sessionId)),
    );
    return result ?? null;
  }

  async setRegistrationSession(session: IRegistrationSession): Promise<void> {
    await this.cache.set(
      buildCacheKey(AUTH_CACHE_KEYS.registrationSession(session.sessionId)),
      session,
      { ttlSeconds: AUTH_CACHE_TTL.registrationSession },
    );
  }

  async deleteRegistrationSession(sessionId: string): Promise<void> {
    await this.cache.delete(
      buildCacheKey(AUTH_CACHE_KEYS.registrationSession(sessionId)),
    );
  }
}
