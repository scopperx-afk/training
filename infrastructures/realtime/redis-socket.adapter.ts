/**
 * redis-socket.adapter.ts
 *
 * NestJS WebSocket adapter that attaches the Socket.IO Redis adapter
 * for horizontal scaling across multiple server instances.
 *
 * When Redis is unavailable, it falls back gracefully to the default
 * in-memory Socket.IO adapter (single-node mode).
 *
 * ─── Registration (main.ts) ────────────────────────────────────────────────
 *
 *   const rtAdapter = app.get(RedisSocketAdapter);
 *   app.useWebSocketAdapter(rtAdapter);
 *
 * ─── How it works ─────────────────────────────────────────────────────────
 *
 *   Socket.IO ships with an in-memory adapter that only works for
 *   single-process deployments. @socket.io/redis-adapter replaces it with
 *   a pub/sub-backed adapter that broadcasts events across all nodes.
 *   Two Redis connections are needed: one for PUB, one for SUB — we get
 *   both from the existing IoRedisAdapter (main client + duplicate).
 */

import { Injectable, Optional, Logger } from '@nestjs/common';
import { IoAdapter }                     from '@nestjs/platform-socket.io';
import { NestApplication }               from '@nestjs/core';
import { ServerOptions, Server }         from 'socket.io';
import { IoRedisAdapter }                from '../../cachemanger/redis/adapters/ioredis.adapter';

@Injectable()
export class RedisSocketAdapter extends IoAdapter {
  private readonly logger = new Logger(RedisSocketAdapter.name);
  private adapterFactory: ((server: Server) => void) | null = null;

  constructor(
    app: NestApplication,
    @Optional() private readonly redis: IoRedisAdapter | null,
  ) {
    super(app);
  }

  /**
   * Must be called after module init (once IoRedisAdapter is connected)
   * but before the first Socket.IO server is created.
   *
   * Dynamically imports @socket.io/redis-adapter to avoid a hard
   * compile-time dependency — if the package is missing, we fall back
   * to in-memory gracefully.
   */
  async connectToRedis(): Promise<void> {
    if (!this.redis) {
      this.logger.warn(
        'IoRedisAdapter not injected — Socket.IO will use in-memory adapter (single-node only)',
      );
      return;
    }

    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { createAdapter } = require('@socket.io/redis-adapter') as {
        createAdapter: (pub: unknown, sub: unknown) => (server: Server) => void;
      };

      const pubClient = this.redis.getClient();
      // Duplicate creates an independent connection for the subscriber.
      // The IoRedisAdapter's subscriber client is already used for cache
      // invalidation pub/sub — we must not share it with Socket.IO.
      const subClient = (pubClient as { duplicate: () => unknown }).duplicate();

      this.adapterFactory = createAdapter(pubClient, subClient);
      this.logger.log('Socket.IO Redis adapter connected ✓');
    } catch (err) {
      this.logger.error(
        `Failed to load @socket.io/redis-adapter — falling back to in-memory: ${String(err)}`,
      );
    }
  }

  /**
   * Called by NestJS for each WebSocket namespace.
   * Attaches the Redis adapter when available.
   */
  createIOServer(port: number, options?: ServerOptions): Server {
    const server: Server = super.createIOServer(port, options ?? {});

    if (this.adapterFactory) {
      server.adapter(this.adapterFactory as Parameters<Server['adapter']>[0]);
      this.logger.debug('Redis adapter attached to Socket.IO server');
    }

    return server;
  }
}
