/**
 * socket-auth.strategy.ts
 *
 * Authenticates Socket.IO connections during the handshake phase.
 * Injected into the gateway via NestJS DI; calls the consumer-provided
 * authValidator function — zero coupling to the auth module.
 *
 * The authValidator is supplied via RealtimeModuleOptions:
 *   RealtimeModule.forRootAsync({
 *     inject:      [JwtService, AuthCacheService],
 *     useFactory:  (jwt, cache) => ({
 *       authValidator: async (token) => {
 *         const payload = await jwt.verifyAsync<AccessTokenPayload>(token, { secret });
 *         if (payload.type !== 'access') return null;
 *         return cache.getCachedUser(payload.sub);
 *       },
 *     }),
 *   })
 */

import { Injectable, Inject, Logger } from '@nestjs/common';
import { REALTIME_MODULE_OPTIONS }     from '../constants/realtime.constants';
import { RealtimeModuleOptions }       from '../types/realtime.types';
import { ISocketUser }                 from '../interfaces/socket-user.interface';
import { extractTokenFromHandshake }   from '../utils/socket.utils';
import type { Socket }                 from 'socket.io';

@Injectable()
export class SocketAuthStrategy {
  private readonly logger = new Logger(SocketAuthStrategy.name);

  constructor(
    @Inject(REALTIME_MODULE_OPTIONS)
    private readonly options: RealtimeModuleOptions,
  ) {}

  /**
   * Authenticates a Socket.IO socket during the handshake.
   * Returns the authenticated user or null if authentication fails.
   *
   * Called by the gateway's handleConnection() hook — before any events
   * are processed, guaranteeing that socket.data.user is always set on
   * authenticated sockets.
   */
  async authenticate(socket: Socket): Promise<ISocketUser | null> {
    const token = extractTokenFromHandshake({
      auth:    socket.handshake.auth as Record<string, unknown>,
      headers: socket.handshake.headers as Record<string, string | undefined>,
      query:   socket.handshake.query  as Record<string, unknown>,
    });

    if (!token) {
      this.logger.debug(`[${socket.id}] No token in handshake — rejecting`);
      return null;
    }

    try {
      const user = await this.options.authValidator(token);
      if (!user) {
        this.logger.debug(`[${socket.id}] authValidator returned null — rejecting`);
      }
      return user;
    } catch (err) {
      this.logger.warn(
        `[${socket.id}] authValidator threw: ${String(err)}`,
      );
      return null;
    }
  }
}
