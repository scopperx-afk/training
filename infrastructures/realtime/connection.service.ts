/**
 * connection.service.ts
 *
 * Tracks every live socket connection.
 *
 * Storage strategy (two-tier):
 *   Primary  → Redis via CacheService (MultiLayerCacheAdapter handles L1+L2)
 *   Fallback → In-memory Map (always maintained, used when Redis is down)
 *
 * Redis key schema:
 *   rt:conn:{socketId}         → ISocketConnection (JSON)  TTL=24h
 *   rt:user:{userId}:sockets   → Set<socketId>             no TTL
 *
 * At 1M connections, each record is ~300B → ~300MB in Redis. Well within
 * Redis limits; in-memory Map is the hot-path fallback.
 */

import {
  Injectable,
  Optional,
  Logger,
  OnModuleDestroy,
  Inject,
} from '@nestjs/common';
import { CacheService }          from '../../cachemanger/cache/cache.service';
import { RedisAdapter }          from '../../cachemanger/redis/adapters/redis.adapter';
import { ISocketConnection }     from '../interfaces/socket-user.interface';
import { ISocketUser }           from '../interfaces/socket-user.interface';
import { REDIS_KEYS,
         CONNECTION_TTL_SECONDS,
         MAX_CONNECTIONS_PER_USER,
         REALTIME_MODULE_OPTIONS } from '../constants/realtime.constants';
import { RealtimeModuleOptions } from '../types/realtime.types';
import { isoNow }                from '../utils/socket.utils';

@Injectable()
export class ConnectionService implements OnModuleDestroy {
  private readonly logger = new Logger(ConnectionService.name);

  /** Always-available in-memory store — fallback when Redis is down. */
  private readonly connections = new Map<string, ISocketConnection>();

  /** In-memory user→sockets index. */
  private readonly userSockets = new Map<string, Set<string>>();

  private readonly maxPerUser: number;

  constructor(
    @Optional() private readonly cache: CacheService | null,
    @Optional() private readonly redis: RedisAdapter | null,

    @Inject(REALTIME_MODULE_OPTIONS)
    options: RealtimeModuleOptions,
  ) {
    this.maxPerUser = options.maxConnectionsPerUser ?? MAX_CONNECTIONS_PER_USER;
  }

  // ─── Register ─────────────────────────────────────────────────────────────

  /**
   * Registers a new socket connection.
   * Returns false if the user has reached maxConnectionsPerUser.
   */
  async register(
    socketId: string,
    user:     ISocketUser,
    meta:     { ip?: string; userAgent?: string; namespace?: string } = {},
  ): Promise<boolean> {
    // Enforce per-user connection cap
    const existing = await this.getSocketsForUser(user.userId);
    if (existing.length >= this.maxPerUser) {
      this.logger.warn(
        `User ${user.userId} hit connection cap (${this.maxPerUser}). Rejecting ${socketId}.`,
      );
      return false;
    }

    const conn: ISocketConnection = {
      socketId,
      userId:      user.userId,
      connectedAt: isoNow(),
      lastSeenAt:  isoNow(),
      rooms:       [],
      metadata:    meta,
    };

    // ── In-memory (always) ──
    this.connections.set(socketId, conn);
    const sockets = this.userSockets.get(user.userId) ?? new Set();
    sockets.add(socketId);
    this.userSockets.set(user.userId, sockets);

    // ── Redis (best-effort) ──
    await this.redisRegister(socketId, user.userId, conn);

    this.logger.debug(`Registered ${socketId} for user ${user.userId}`);
    return true;
  }

  // ─── Remove ───────────────────────────────────────────────────────────────

  async remove(socketId: string): Promise<void> {
    const conn = this.connections.get(socketId);
    if (!conn) return;

    const { userId } = conn;

    // ── In-memory ──
    this.connections.delete(socketId);
    const sockets = this.userSockets.get(userId);
    if (sockets) {
      sockets.delete(socketId);
      if (sockets.size === 0) this.userSockets.delete(userId);
    }

    // ── Redis ──
    await this.redisRemove(socketId, userId);

    this.logger.debug(`Removed ${socketId} for user ${userId}`);
  }

  // ─── Queries ──────────────────────────────────────────────────────────────

  getConnection(socketId: string): ISocketConnection | undefined {
    return this.connections.get(socketId);
  }

  /** Returns all socket IDs currently connected for a given user. */
  async getSocketsForUser(userId: string): Promise<string[]> {
    // Try in-memory first (O(1))
    const inMem = this.userSockets.get(userId);
    if (inMem && inMem.size > 0) return [...inMem];

    // Fallback to Redis
    if (this.redis?.isConnected()) {
      try {
        return await this.redis.smembers(REDIS_KEYS.userSockets(userId));
      } catch {
        // Redis error — return in-memory result (may be empty on cold start)
      }
    }

    return [];
  }

  /** Returns true if the user has at least one active connection. */
  isUserConnected(userId: string): boolean {
    const sockets = this.userSockets.get(userId);
    return !!sockets && sockets.size > 0;
  }

  /** Total live connections across all users. */
  get totalConnections(): number {
    return this.connections.size;
  }

  // ─── Heartbeat ────────────────────────────────────────────────────────────

  async refreshLastSeen(socketId: string): Promise<void> {
    const conn = this.connections.get(socketId);
    if (!conn) return;

    conn.lastSeenAt = isoNow();

    // Refresh Redis TTL
    if (this.cache) {
      await this.cache
        .set(REDIS_KEYS.connection(socketId) as never, conn, {
          ttlSeconds: CONNECTION_TTL_SECONDS,
          skipL1:     true, // already updated in-memory above
        })
        .catch(() => {});
    }
  }

  // ─── Room tracking ────────────────────────────────────────────────────────

  addRoomToConnection(socketId: string, roomId: string): void {
    const conn = this.connections.get(socketId);
    if (conn && !conn.rooms.includes(roomId)) {
      conn.rooms.push(roomId);
    }
  }

  removeRoomFromConnection(socketId: string, roomId: string): void {
    const conn = this.connections.get(socketId);
    if (conn) {
      conn.rooms = conn.rooms.filter((r) => r !== roomId);
    }
  }

  // ─── Lifecycle ────────────────────────────────────────────────────────────

  onModuleDestroy(): void {
    this.connections.clear();
    this.userSockets.clear();
  }

  // ─── Private: Redis ops ───────────────────────────────────────────────────

  private async redisRegister(
    socketId: string,
    userId:   string,
    conn:     ISocketConnection,
  ): Promise<void> {
    if (!this.redis?.isConnected()) return;

    try {
      await Promise.all([
        this.redis.set(
          REDIS_KEYS.connection(socketId),
          JSON.stringify(conn),
          { ttlSeconds: CONNECTION_TTL_SECONDS },
        ),
        this.redis.sadd(REDIS_KEYS.userSockets(userId), socketId),
      ]);
    } catch (err) {
      this.logger.warn(`Redis register failed for ${socketId}: ${String(err)}`);
    }
  }

  private async redisRemove(socketId: string, userId: string): Promise<void> {
    if (!this.redis?.isConnected()) return;

    try {
      await Promise.all([
        this.redis.del(REDIS_KEYS.connection(socketId)),
        this.redis.srem(REDIS_KEYS.userSockets(userId), socketId),
      ]);
    } catch (err) {
      this.logger.warn(`Redis remove failed for ${socketId}: ${String(err)}`);
    }
  }
}
