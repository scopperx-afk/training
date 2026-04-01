// src/users/constants/user-cache.constants.ts

/** TTL values in seconds */
export const USER_CACHE_TTL = {
  /** Full self-view including relations — expensive query, cache longer */
  ME_PROFILE: 5 * 60, // 5 minutes
  /** Safe user row — used by other modules */
  SAFE_PROFILE: 3 * 60, // 3 minutes
  /** Email lookup — shorter TTL because email can change */
  BY_EMAIL: 2 * 60, // 2 minutes
  /** Username lookup */
  BY_USERNAME: 2 * 60, // 2 minutes
} as const;

/** Cache key builders — single place for all key patterns */
export const USER_CACHE_KEYS = {
  me: (userId: string) => `users:me:${userId}`,
  safe: (userId: string) => `users:safe:${userId}`,
  byEmail: (email: string) => `users:email:${email}`,
  byUsername: (username: string) => `users:username:${username}`,

  /**
   * Returns all keys for a user — used during cache invalidation.
   * Note: does NOT include byEmail / byUsername because those require
   * knowing the current values. The caller is responsible for passing them.
   */
  allForUser: (userId: string): string[] => [
    USER_CACHE_KEYS.me(userId),
    USER_CACHE_KEYS.safe(userId),
  ],
} as const;
