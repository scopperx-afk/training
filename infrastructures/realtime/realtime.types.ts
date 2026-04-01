/**
 * realtime.types.ts
 *
 * Type aliases and module configuration types.
 */

import { DynamicModule, InjectionToken } from '@nestjs/common';
import { ISocketUser }                    from '../interfaces/socket-user.interface';
import { ServerOptions }                  from 'socket.io';

// ─── Branded type aliases ─────────────────────────────────────────────────────

export type UserId   = string & { readonly _brand: 'UserId'   };
export type RoomId   = string & { readonly _brand: 'RoomId'   };
export type SocketId = string & { readonly _brand: 'SocketId' };

// ─── Auth Validator ───────────────────────────────────────────────────────────

/**
 * Function the consumer provides to authenticate a raw JWT token.
 * Called once per connection during the handshake.
 * Return null to reject the connection.
 *
 * Example — wire up your existing JwtStrategy logic:
 * ```ts
 * useFactory: (jwt: JwtService, cache: AuthCacheService) => ({
 *   authValidator: async (token) => {
 *     const payload = await jwt.verifyAsync<AccessTokenPayload>(token, { secret });
 *     return cache.getCachedUser(payload.sub);
 *   },
 * }),
 * inject: [JwtService, AuthCacheService],
 * ```
 */
export type SocketAuthValidator = (token: string) => Promise<ISocketUser | null>;

// ─── Rate Limit ───────────────────────────────────────────────────────────────

export interface RateLimitOptions {
  /** Maximum events per window per socket. */
  maxEvents:  number;
  /** Window size in milliseconds. */
  windowMs:   number;
}

// ─── Module Options ───────────────────────────────────────────────────────────

export interface RealtimeModuleOptions {
  /**
   * JWT → ISocketUser resolver.
   * Required — there is no default; every deployment must provide this.
   */
  authValidator: SocketAuthValidator;

  /**
   * Socket.IO namespace. Defaults to '/' (the default namespace).
   * Use a dedicated namespace (e.g. '/rt') to isolate realtime traffic
   * from other Socket.IO namespaces.
   */
  namespace?: string;

  /**
   * Milliseconds between client heartbeat pings.
   * Clients that miss pings for PRESENCE_TTL_SECONDS are marked offline.
   * Default: 30 000 (30 s)
   */
  heartbeatIntervalMs?: number;

  /**
   * Seconds before a presence record expires without a heartbeat.
   * Should be ≥ 3× heartbeatIntervalMs / 1000.
   * Default: 90
   */
  presenceTtlSeconds?: number;

  /**
   * Maximum simultaneous Socket.IO connections per userId.
   * Extra connections are immediately disconnected with code 4429.
   * Default: 10
   */
  maxConnectionsPerUser?: number;

  /**
   * Passed through to the Socket.IO Server constructor.
   * Merge your CORS, ping-timeout, transport preferences here.
   */
  socketOptions?: Partial<ServerOptions>;

  /**
   * Per-socket rate limiting on CLIENT_EVENTS.
   * Prevents event-flood attacks without dropping the connection.
   */
  rateLimit?: RateLimitOptions;

  /**
   * Whether to mount the Socket.IO Redis adapter for multi-node pub/sub.
   * Requires IoRedisAdapter to be available via DI (inject RedisModule).
   * Default: true (gracefully degrades to in-memory if Redis is unavailable)
   */
  useRedisAdapter?: boolean;
}

// ─── Async Module Options ─────────────────────────────────────────────────────

export interface RealtimeModuleAsyncOptions {
  imports?:       DynamicModule['imports'];
  inject?:        InjectionToken[];
  useFactory:     (...args: unknown[]) => Promise<RealtimeModuleOptions> | RealtimeModuleOptions;
  /** Extra providers available inside the module scope (e.g. services for useFactory). */
  extraProviders?: DynamicModule['providers'];
}

// ─── Internal ─────────────────────────────────────────────────────────────────

/** Rate-limit bucket stored per socket. */
export interface RateLimitBucket {
  count:    number;
  resetAt:  number;   // epoch ms
}
