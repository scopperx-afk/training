/**
 * realtime.module.ts
 *
 * @Global() NestJS module — import once in AppModule, use everywhere.
 *
 * ─── Minimal setup (standalone) ───────────────────────────────────────────
 *
 *   RealtimeModule.forRootAsync({
 *     imports:     [AuthModule],
 *     inject:      [JwtService, AuthCacheService],
 *     useFactory:  (jwt: JwtService, cache: AuthCacheService) => ({
 *       authValidator: async (token) => {
 *         try {
 *           const payload = await jwt.verifyAsync<AccessTokenPayload>(token, {
 *             secret: process.env.JWT_SECRET,
 *           });
 *           if (payload.type !== 'access') return null;
 *           return cache.getCachedUser(payload.sub);
 *         } catch {
 *           return null;
 *         }
 *       },
 *     }),
 *   })
 *
 * ─── Full setup (with Redis, Events, Queue) ────────────────────────────────
 *
 *   RealtimeModule.forRootAsync({
 *     imports:    [CacheManagerModule.forRoot(...), EventsModule.forRoot(...), QueueModule.forRoot(...)],
 *     inject:     [JwtService, AuthCacheService],
 *     useFactory: (jwt, cache) => ({
 *       authValidator: async (token) => { ... },
 *       presenceTtlSeconds:    90,
 *       maxConnectionsPerUser: 10,
 *       useRedisAdapter:       true,
 *       rateLimit: { maxEvents: 60, windowMs: 60_000 },
 *     }),
 *   })
 *
 * ─── Wiring up the Redis Socket.IO adapter (main.ts) ──────────────────────
 *
 *   const rtAdapter = app.get(RedisSocketAdapter);
 *   await rtAdapter.connectToRedis();
 *   app.useWebSocketAdapter(rtAdapter);
 *
 * ─── Using in a feature module ─────────────────────────────────────────────
 *
 *   // No imports needed — module is @Global()
 *   constructor(private readonly realtime: RealtimeService) {}
 *
 *   async notifyUser(userId: string, payload: unknown) {
 *     this.realtime.emitToUser(userId, 'notification', payload);
 *   }
 *
 *   // Async via queue (no direct service reference needed):
 *   await this.queue.add({
 *     queueName: 'realtime',
 *     jobName:   'rt.emit-to-user',
 *     payload:   { userId, event: 'notification', data: payload },
 *   });
 */

import {
  Module,
  Global,
  DynamicModule,
  Provider,
} from '@nestjs/common';

// ── Services ──────────────────────────────────────────────────────────────────
import { RealtimeGateway }    from './gateway/realtime.gateway';
import { SocketAuthStrategy } from './strategies/socket-auth.strategy';
import { RedisSocketAdapter } from './adapters/redis-socket.adapter';
import { ConnectionService }  from './services/connection.service';
import { RoomService }        from './services/room.service';
import { PresenceService }    from './services/presence.service';
import { RealtimeService }    from './services/realtime.service';

// ── Types ─────────────────────────────────────────────────────────────────────
import {
  RealtimeModuleOptions,
  RealtimeModuleAsyncOptions,
} from './types/realtime.types';
import { REALTIME_MODULE_OPTIONS } from './constants/realtime.constants';

// ── Core providers shared between forRoot and forRootAsync ────────────────────
const CORE_PROVIDERS: Provider[] = [
  SocketAuthStrategy,
  RedisSocketAdapter,
  ConnectionService,
  RoomService,
  PresenceService,
  RealtimeService,
  RealtimeGateway,
];

const EXPORTS = [
  RealtimeService,
  ConnectionService,
  RoomService,
  PresenceService,
  RedisSocketAdapter,
];

@Global()
@Module({})
export class RealtimeModule {

  // ─── Sync ─────────────────────────────────────────────────────────────────

  static forRoot(options: RealtimeModuleOptions): DynamicModule {
    return {
      module:    RealtimeModule,
      providers: [
        { provide: REALTIME_MODULE_OPTIONS, useValue: options },
        ...CORE_PROVIDERS,
      ],
      exports: EXPORTS,
    };
  }

  // ─── Async (recommended) ──────────────────────────────────────────────────

  static forRootAsync(asyncOptions: RealtimeModuleAsyncOptions): DynamicModule {
    const optionsProvider: Provider = {
      provide:    REALTIME_MODULE_OPTIONS,
      useFactory: asyncOptions.useFactory,
      inject:     (asyncOptions.inject ?? []) as never[],
    };

    return {
      module:    RealtimeModule,
      imports:   asyncOptions.imports ?? [],
      providers: [
        optionsProvider,
        ...(asyncOptions.extraProviders ?? []),
        ...CORE_PROVIDERS,
      ],
      exports: EXPORTS,
    };
  }
}
