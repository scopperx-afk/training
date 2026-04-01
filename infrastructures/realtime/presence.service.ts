/**
 * presence.service.ts
 *
 * Tracks user online/offline status.
 *
 * Strategy: Redis-primary with in-memory read-through cache.
 *   • Redis key: rt:presence:{userId} — TTL refreshed on heartbeat
 *   • In-memory Map: hot-path read cache, always consistent on this node
 *
 * "Online" definition:
 *   A user is online if their presence key exists in Redis with a valid TTL.
 *   The TTL = PRESENCE_TTL_SECONDS (default 90s = 3× heartbeat interval).
 *   If a client stops sending heartbeats, the key expires and the user is
 *   automatically considered offline without an explicit disconnect event.
 *   This handles crashed clients and abrupt disconnects cleanly.
 *
 * Events emitted on status changes:
 *   SERVER_EVENTS.PRESENCE_CHANGED → broadcast to subscribers via EventBus
 */

import {
  Injectable,
  Optional,
  Logger,
  OnModuleDestroy,
  Inject,
} from '@nestjs/common';
import { RedisAdapter }                 from '../../cachemanger/redis/adapters/redis.adapter';
import { EventBusAdapter }              from '../../events/event-bus.adapter';
import {
  IPresenceData,
  IPresenceSnapshot,
  PresenceMap,
  PresenceStatus,
} from '../interfaces/presence.interface';
import {
  REDIS_KEYS,
  PRESENCE_TTL_SECONDS,
  REALTIME_MODULE_OPTIONS,
  SERVER_EVENTS,
} from '../constants/realtime.constants';
import { RealtimeModuleOptions } from '../types/realtime.types';
import { isoNow, safeJsonParse } from '../utils/socket.utils';

@Injectable()
export class PresenceService implements OnModuleDestroy {
  private readonly logger = new Logger(PresenceService.name);

  /** In-memory presence cache — avoids Redis round-trip on hot reads. */
  private readonly cache = new Map<string, IPresenceData>();

  private readonly presenceTtl: number;

  constructor(
    @Optional() private readonly redis: RedisAdapter | null,
    @Optional() private readonly eventBus: EventBusAdapter | null,

    @Inject(REALTIME_MODULE_OPTIONS)
    options: RealtimeModuleOptions,
  ) {
    this.presenceTtl = options.presenceTtlSeconds ?? PRESENCE_TTL_SECONDS;
  }

  // ─── Set online ───────────────────────────────────────────────────────────

  async setOnline(userId: string, meta: { devices?: string[] } = {}): Promise<void> {
    const existing = await this.getPresence(userId);
    const isNew    = !existing || existing.status === 'offline';

    const presence: IPresenceData = {
      userId,
      status:      'online',
      connections: (existing?.connections ?? 0) + 1,
      onlineSince: existing?.onlineSince ?? isoNow(),
      lastSeenAt:  isoNow(),
      devices:     meta.devices ?? existing?.devices,
    };

    this.cache.set(userId, presence);
    await this.redisPersist(userId, presence);

    if (isNew) {
      this.logger.debug(`User ${userId} is now online`);
      await this.publishPresenceChange(userId, 'online');
    }
  }

  // ─── Set offline ──────────────────────────────────────────────────────────

  /**
   * Decrements the connection count for a user.
   * Only marks the user as "offline" when their last connection drops.
   */
  async setOffline(userId: string): Promise<void> {
    const existing = await this.getPresence(userId);
    const count    = Math.max(0, (existing?.connections ?? 1) - 1);

    if (count === 0) {
      // Last connection — mark offline and clean up
      this.cache.delete(userId);
      await this.redisDelete(userId);
      this.logger.debug(`User ${userId} is now offline`);
      await this.publishPresenceChange(userId, 'offline');
    } else {
      // Still has other active connections
      const updated: IPresenceData = {
        ...(existing!),
        connections: count,
        lastSeenAt:  isoNow(),
      };
      this.cache.set(userId, updated);
      await this.redisPersist(userId, updated);
    }
  }

  // ─── Heartbeat ────────────────────────────────────────────────────────────

  /** Refreshes the Redis TTL and lastSeenAt for a user. */
  async heartbeat(userId: string): Promise<void> {
    const presence = await this.getPresence(userId);
    if (!presence || presence.status !== 'online') return;

    const updated: IPresenceData = { ...presence, lastSeenAt: isoNow() };
    this.cache.set(userId, updated);
    await this.redisPersist(userId, updated);
  }

  // ─── Queries ──────────────────────────────────────────────────────────────

  async getPresence(userId: string): Promise<IPresenceData | null> {
    // 1. In-memory cache (O(1))
    const cached = this.cache.get(userId);
    if (cached) return cached;

    // 2. Redis
    if (this.redis?.isConnected()) {
      try {
        const raw = await this.redis.get(REDIS_KEYS.presence(userId));
        if (raw) {
          const presence = safeJsonParse<IPresenceData>(raw);
          if (presence) {
            this.cache.set(userId, presence);  // backfill local cache
            return presence;
          }
        }
      } catch {
        // Redis error — return null, presence system degrades gracefully
      }
    }

    return null;
  }

  async isOnline(userId: string): Promise<boolean> {
    const p = await this.getPresence(userId);
    return p?.status === 'online';
  }

  async getSnapshot(userId: string): Promise<IPresenceSnapshot | null> {
    const p = await this.getPresence(userId);
    if (!p) return null;
    return { userId: p.userId, status: p.status, lastSeenAt: p.lastSeenAt };
  }

  /**
   * Batch presence lookup — efficient for rendering user lists.
   * Returns a Map<userId, IPresenceData | null>.
   */
  async getPresenceMany(userIds: string[]): Promise<PresenceMap> {
    const result: PresenceMap = new Map();

    // Separate in-memory hits from Redis misses
    const redisMisses: string[] = [];
    for (const uid of userIds) {
      const cached = this.cache.get(uid);
      if (cached) {
        result.set(uid, cached);
      } else {
        redisMisses.push(uid);
        result.set(uid, null);
      }
    }

    if (redisMisses.length === 0 || !this.redis?.isConnected()) {
      return result;
    }

    // Batch Redis fetch via pipeline
    try {
      const pipeline = await this.redis.pipeline(
        redisMisses.map((uid) => ['GET', REDIS_KEYS.presence(uid)]),
      );
      pipeline.forEach(([err, raw], idx) => {
        if (err || typeof raw !== 'string') return;
        const parsed = safeJsonParse<IPresenceData>(raw);
        if (parsed) {
          result.set(redisMisses[idx], parsed);
          this.cache.set(redisMisses[idx], parsed);
        }
      });
    } catch (err) {
      this.logger.warn(`Batch presence fetch failed: ${String(err)}`);
    }

    return result;
  }

  // ─── Lifecycle ────────────────────────────────────────────────────────────

  onModuleDestroy(): void {
    this.cache.clear();
  }

  // ─── Private ─────────────────────────────────────────────────────────────

  private async redisPersist(userId: string, presence: IPresenceData): Promise<void> {
    if (!this.redis?.isConnected()) return;
    try {
      await this.redis.set(
        REDIS_KEYS.presence(userId),
        JSON.stringify(presence),
        { ttlSeconds: this.presenceTtl },
      );
    } catch (err) {
      this.logger.warn(`Presence persist failed for ${userId}: ${String(err)}`);
    }
  }

  private async redisDelete(userId: string): Promise<void> {
    if (!this.redis?.isConnected()) return;
    try {
      await this.redis.del(REDIS_KEYS.presence(userId));
    } catch {
      // Ignore — key may have already expired
    }
  }

  private async publishPresenceChange(
    userId: string,
    status: PresenceStatus,
  ): Promise<void> {
    if (!this.eventBus) return;
    try {
      await this.eventBus.publish({
        eventName:   SERVER_EVENTS.PRESENCE_CHANGED,
        eventId:     `${userId}-${Date.now()}`,
        occurredAt:  isoNow(),
        payload:     { userId, status, timestamp: isoNow() },
      });
    } catch (err) {
      this.logger.warn(`Presence event publish failed: ${String(err)}`);
    }
  }
}
