/**
 * room.service.ts
 *
 * Manages room membership — a thin orchestration layer on top of:
 *   • Socket.IO's native room join/leave (handles message routing)
 *   • Redis Sets (provides queryable member index across nodes)
 *   • ConnectionService (updates per-socket room list)
 *
 * Responsibilities:
 *   - Validate room IDs
 *   - Enforce MAX_ROOM_MEMBERS
 *   - Keep Redis index in sync
 *   - Return room member snapshots
 *
 * Note: Actual pub/sub broadcast for room events is handled by
 * RealtimeService, not here. This service is purely about membership.
 */

import { Injectable, Optional, Logger } from '@nestjs/common';
import { Server }                        from 'socket.io';
import { RedisAdapter }                  from '../../cachemanger/redis/adapters/redis.adapter';
import { ConnectionService }             from './connection.service';
import {
  REDIS_KEYS,
  MAX_ROOM_MEMBERS,
  ROOM_TTL_SECONDS,
} from '../constants/realtime.constants';
import { sanitizeRoomId } from '../utils/socket.utils';

@Injectable()
export class RoomService {
  private readonly logger = new Logger(RoomService.name);

  /** Server reference set by the gateway after bootstrap. */
  private server: Server | null = null;

  constructor(
    private readonly connections: ConnectionService,
    @Optional() private readonly redis: RedisAdapter | null,
  ) {}

  /** Called once from the gateway after @WebSocketServer() is injected. */
  setServer(server: Server): void {
    this.server = server;
  }

  // ─── Join ─────────────────────────────────────────────────────────────────

  /**
   * Adds a socket to a room.
   * Returns false if the room ID is invalid or the room is full.
   */
  async join(socketId: string, rawRoomId: string): Promise<boolean> {
    const roomId = sanitizeRoomId(rawRoomId);
    if (!roomId) {
      this.logger.warn(`[${socketId}] Invalid room ID: "${rawRoomId}"`);
      return false;
    }

    // Enforce member cap
    const memberCount = await this.getMemberCount(roomId);
    if (memberCount >= MAX_ROOM_MEMBERS) {
      this.logger.warn(`Room ${roomId} is full (${memberCount} members)`);
      return false;
    }

    const conn = this.connections.getConnection(socketId);
    if (!conn) return false;

    // Socket.IO join (handles cross-node routing via Redis adapter)
    const socket = this.server?.sockets.sockets.get(socketId);
    if (socket) {
      socket.join(roomId);
    }

    // Update local connection record
    this.connections.addRoomToConnection(socketId, roomId);

    // Update Redis member index
    await this.redisJoin(roomId, conn.userId);

    this.logger.debug(`${socketId} (user:${conn.userId}) joined room ${roomId}`);
    return true;
  }

  // ─── Leave ────────────────────────────────────────────────────────────────

  async leave(socketId: string, rawRoomId: string): Promise<void> {
    const roomId = sanitizeRoomId(rawRoomId);
    if (!roomId) return;

    const conn = this.connections.getConnection(socketId);
    if (!conn) return;

    const socket = this.server?.sockets.sockets.get(socketId);
    if (socket) {
      socket.leave(roomId);
    }

    this.connections.removeRoomFromConnection(socketId, roomId);
    await this.redisLeave(roomId, conn.userId);

    this.logger.debug(`${socketId} (user:${conn.userId}) left room ${roomId}`);
  }

  /** Removes a socket from ALL rooms it joined. Called on disconnect. */
  async leaveAll(socketId: string): Promise<void> {
    const conn = this.connections.getConnection(socketId);
    if (!conn) return;

    const rooms = [...conn.rooms];
    for (const roomId of rooms) {
      await this.leave(socketId, roomId);
    }
  }

  // ─── Queries ──────────────────────────────────────────────────────────────

  /** Returns userIds of all members in a room (from Redis index). */
  async getMembers(roomId: string): Promise<string[]> {
    if (this.redis?.isConnected()) {
      try {
        return await this.redis.smembers(REDIS_KEYS.roomMembers(roomId));
      } catch {
        // Redis error — fall through
      }
    }

    // Local fallback: derive from Socket.IO in-process rooms
    if (this.server) {
      const socketIds = this.server.sockets.adapter.rooms.get(roomId);
      if (socketIds) {
        return [...socketIds]
          .map((sid) => this.connections.getConnection(sid)?.userId)
          .filter((uid): uid is string => !!uid);
      }
    }

    return [];
  }

  async getMemberCount(roomId: string): Promise<number> {
    if (this.redis?.isConnected()) {
      try {
        return await this.redis.scard(REDIS_KEYS.roomMembers(roomId));
      } catch {
        // Fall through
      }
    }

    return this.server?.sockets.adapter.rooms.get(roomId)?.size ?? 0;
  }

  // ─── Private: Redis ops ───────────────────────────────────────────────────

  private async redisJoin(roomId: string, userId: string): Promise<void> {
    if (!this.redis?.isConnected()) return;
    try {
      await Promise.all([
        this.redis.sadd(REDIS_KEYS.roomMembers(roomId), userId),
        this.redis.expire(REDIS_KEYS.roomMembers(roomId), ROOM_TTL_SECONDS),
      ]);
    } catch (err) {
      this.logger.warn(`Redis room join failed: ${String(err)}`);
    }
  }

  private async redisLeave(roomId: string, userId: string): Promise<void> {
    if (!this.redis?.isConnected()) return;
    try {
      const remaining = await this.redis.srem(REDIS_KEYS.roomMembers(roomId), userId);
      // If the set is now empty, let it expire naturally (ROOM_TTL_SECONDS)
      // rather than deleting immediately — avoids a race with re-joins.
      void remaining;
    } catch (err) {
      this.logger.warn(`Redis room leave failed: ${String(err)}`);
    }
  }
}
