import {
  Injectable, Inject, Optional,
  OnApplicationBootstrap, OnApplicationShutdown,
} from '@nestjs/common';
import { RedisAdapter }        from './adapters/redis.adapter';
import { IoRedisAdapter }      from './adapters/ioredis.adapter';
import { REDIS_MODULE_OPTIONS, REDIS_LOGGER_TOKEN } from './redis.tokens';
import { IRedisLogger }        from './redis.interface';
import {
  RedisModuleOptions, RedisSetOptions, RedisScanOptions,
  RedisHealthSnapshot, RedisStats, PubSubHandler, PubSubSubscription,
} from './redis.types';
import { isoNow, buildChannel } from './redis.utils';
import { isRedisError }         from './redis.errors';

@Injectable()
export class RedisService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger:    IRedisLogger | null;
  private readonly safeMode:  boolean;
  private readonly keyPrefix: string;

  constructor(
    private readonly adapter: RedisAdapter,

    @Optional() @Inject(REDIS_MODULE_OPTIONS)
    private readonly options: RedisModuleOptions = { connection: {} },

    @Optional() @Inject(REDIS_LOGGER_TOKEN)
    logger: IRedisLogger | null = null,
  ) {
    this.logger    = logger ? logger.child('RedisService') : null;
    this.safeMode  = options.safeMode !== false;
    this.keyPrefix = options.keyPrefix ?? '';
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.adapter.onInit?.();
    this.logger?.debug('RedisService ready', { keyPrefix: this.keyPrefix });
  }

  async onApplicationShutdown(): Promise<void> {
    this.logger?.debug('RedisService shutting down');
    await this.adapter.onDestroy?.();
  }

  // ─── String ───────────────────────────────────────────────────────────────

  async get(key: string): Promise<string | null> {
    return this.safe('get', () => this.adapter.get(this.k(key)));
  }

  async set(key: string, value: string, options?: RedisSetOptions): Promise<'OK' | null> {
    return this.safe('set', () => this.adapter.set(this.k(key), value, options));
  }

  async del(...keys: string[]): Promise<number> {
    if (keys.length === 0) return 0;
    return this.safe('del', () => this.adapter.del(...keys.map((k) => this.k(k))));
  }

  async exists(...keys: string[]): Promise<number> {
    return this.safe('exists', () => this.adapter.exists(...keys.map((k) => this.k(k))));
  }

  async expire(key: string, seconds: number): Promise<number> {
    return this.safe('expire', () => this.adapter.expire(this.k(key), seconds));
  }

  async pexpire(key: string, ms: number): Promise<number> {
    return this.safe('pexpire', () => this.adapter.pexpire(this.k(key), ms));
  }

  async ttl(key: string): Promise<number> {
    return this.safe('ttl', () => this.adapter.ttl(this.k(key)));
  }

  async pttl(key: string): Promise<number> {
    return this.safe('pttl', () => this.adapter.pttl(this.k(key)));
  }

  // ─── Hash ─────────────────────────────────────────────────────────────────

  async hget(key: string, field: string): Promise<string | null> { return this.safe('hget', () => this.adapter.hget(this.k(key), field)); }
  async hset(key: string, field: string, value: string): Promise<number> { return this.safe('hset', () => this.adapter.hset(this.k(key), field, value)); }
  async hmget(key: string, ...fields: string[]): Promise<Array<string | null>> { return this.safe('hmget', () => this.adapter.hmget(this.k(key), ...fields)); }
  async hmset(key: string, data: Record<string, string>): Promise<'OK'> { return this.safe('hmset', () => this.adapter.hmset(this.k(key), data)); }
  async hdel(key: string, ...fields: string[]): Promise<number> { return this.safe('hdel', () => this.adapter.hdel(this.k(key), ...fields)); }
  async hgetall(key: string): Promise<Record<string, string> | null> { return this.safe('hgetall', () => this.adapter.hgetall(this.k(key))); }

  // ─── Set ──────────────────────────────────────────────────────────────────

  async sadd(key: string, ...members: string[]): Promise<number> { return this.safe('sadd', () => this.adapter.sadd(this.k(key), ...members)); }
  async srem(key: string, ...members: string[]): Promise<number> { return this.safe('srem', () => this.adapter.srem(this.k(key), ...members)); }
  async smembers(key: string): Promise<string[]> { return this.safe('smembers', () => this.adapter.smembers(this.k(key))); }

  // ─── Scan ─────────────────────────────────────────────────────────────────

  async scan(pattern?: string): Promise<string[]> {
    const match = `${this.keyPrefix}${pattern ?? '*'}`;
    return this.safe('scan', () => this.adapter.scanMatch(match));
  }

  async scanRaw(pattern?: string): Promise<string[]> {
    return this.safe('scan', () => this.adapter.scanMatch(pattern ?? '*'));
  }

  // ─── Pub/Sub ──────────────────────────────────────────────────────────────

  async publish(channel: string, message: string): Promise<number> {
    return this.safe('publish', () => this.adapter.publish(buildChannel(this.keyPrefix, channel), message));
  }

  async subscribe(channel: string, handler: PubSubHandler): Promise<PubSubSubscription> {
    return this.safe('subscribe', () => this.adapter.subscribe(buildChannel(this.keyPrefix, channel), handler));
  }

  // ─── Scripting ────────────────────────────────────────────────────────────

  async eval(script: string, numkeys: number, ...args: string[]): Promise<unknown> {
    return this.safe('eval', () => this.adapter.eval(script, numkeys, ...args));
  }

  /** FIX #3: Use evalCached for automatic EVALSHA with EVAL fallback */
  async evalCached(script: string, numkeys: number, ...args: string[]): Promise<unknown> {
    if (this.adapter instanceof IoRedisAdapter) {
      return this.safe('evalCached', () => (this.adapter as IoRedisAdapter).evalCached(script, numkeys, ...args));
    }
    return this.safe('eval', () => this.adapter.eval(script, numkeys, ...args));
  }

  async evalsha(sha: string, numkeys: number, ...args: string[]): Promise<unknown> {
    return this.safe('evalsha', () => this.adapter.evalsha(sha, numkeys, ...args));
  }

  async scriptLoad(script: string): Promise<string> {
    return this.safe('scriptLoad', () => this.adapter.scriptLoad(script));
  }

  async pipeline(commands: Array<[string, ...string[]]>): Promise<Array<[Error | null, unknown]>> {
    return this.safe('pipeline', () => this.adapter.pipeline(commands));
  }

  // ─── Health & Diagnostics ─────────────────────────────────────────────────

  async ping(): Promise<string>                           { return this.safe('ping', () => this.adapter.ping()); }
  async pingMs(): Promise<number>                         { return this.safe('pingMs', () => this.adapter.pingMs()); }
  async getHealthSnapshot(): Promise<RedisHealthSnapshot> { return this.adapter.getHealthSnapshot(); }
  async getStats(): Promise<RedisStats>                   { return this.adapter.getStats(); }
  isConnected(): boolean                                  { return this.adapter.isConnected(); }

  /**
   * FIX #1: getClient() — exposes the raw ioredis instance.
   * Used by token aliases for BullMQ and Events module.
   */
  getClient(): unknown {
    if (this.adapter instanceof IoRedisAdapter) {
      return (this.adapter as IoRedisAdapter).getClient();
    }
    return this.adapter; // fallback for custom adapters
  }

  getAdapter(): RedisAdapter { return this.adapter; }

  // ─── Private ──────────────────────────────────────────────────────────────

  private k(key: string): string { return `${this.keyPrefix}${key}`; }

  private async safe<T>(op: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (isRedisError(err)) {
        this.logger?.error(`RedisService.${op} failed`, err, { retryable: err.retryable });
      } else {
        this.logger?.error(`RedisService.${op} unexpected error`, err);
      }
      throw err;
    }
  }
}
