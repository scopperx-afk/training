
import { Injectable, Inject, Optional } from '@nestjs/common';
import { RedisAdapter } from './redis.adapter';
import {
  RedisModuleOptions,
  RedisConnectionState,
  RedisSetOptions,
  RedisScanOptions,
  PubSubHandler,
  PubSubSubscription,
  RedisHealthSnapshot,
  RedisStats,
} from '../redis.types';
import {
  REDIS_MODULE_OPTIONS,
  REDIS_LOGGER_TOKEN,
  REDIS_METRICS_TOKEN,
} from '../redis.tokens';
import {
  DEFAULT_REDIS_HOST,
  DEFAULT_REDIS_PORT,
  DEFAULT_REDIS_DB,
  DEFAULT_CONNECT_TIMEOUT_MS,
  DEFAULT_CONNECTION_NAME,
  DEFAULT_MAX_RETRIES,
  DEFAULT_RETRY_DELAY_MS,
  DEFAULT_MAX_RETRY_DELAY_MS,
  DEFAULT_RETRY_BACKOFF,
  DEFAULT_SCAN_COUNT,
  MAX_SCAN_KEYS,
  REDIS_METRIC_NAMES,
} from '../redis.constants';
import { calculateRetryDelay, isoNow, sha1 } from '../redis.utils';
import {
  RedisConnectionError,
  RedisAuthError,
  RedisCommandError,
  RedisPubSubError,
} from '../redis.errors';
import { IRedisLogger, IRedisMetricsRecorder } from '../redis.interface';

// ─── Minimal ioredis surface ──────────────────────────────────────────────────

interface IORedisInstance {
  status: string;
  connect(): Promise<void>;
  quit(): Promise<string>;
  disconnect(): void;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ...args: unknown[]): Promise<string | null>;
  del(...keys: string[]): Promise<number>;
  exists(...keys: string[]): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
  pexpire(key: string, ms: number): Promise<number>;
  ttl(key: string): Promise<number>;
  pttl(key: string): Promise<number>;
  hget(key: string, field: string): Promise<string | null>;
  hset(key: string, field: string, value: string): Promise<number>;
  hmget(key: string, ...fields: string[]): Promise<Array<string | null>>;
  hmset(key: string, ...pairs: string[]): Promise<string>;
  hdel(key: string, ...fields: string[]): Promise<number>;
  hgetall(key: string): Promise<Record<string, string> | null>;
  hexists(key: string, field: string): Promise<number>;
  sadd(key: string, ...members: string[]): Promise<number>;
  srem(key: string, ...members: string[]): Promise<number>;
  smembers(key: string): Promise<string[]>;
  sismember(key: string, member: string): Promise<number>;
  scard(key: string): Promise<number>;
  scan(cursor: string, ...args: string[]): Promise<[string, string[]]>;
  publish(channel: string, message: string): Promise<number>;
  subscribe(...channels: string[]): Promise<number>;
  unsubscribe(...channels: string[]): Promise<number>;
  ping(message?: string): Promise<string>;
  eval(script: string, numkeys: number | string, ...args: string[]): Promise<unknown>;
  evalsha(sha: string, numkeys: number | string, ...args: string[]): Promise<unknown>;
  script(command: 'LOAD', script: string): Promise<string>;
  on(event: string, listener: (...args: unknown[]) => void): this;
  off(event: string, listener: (...args: unknown[]) => void): this;
  pipeline(): {
    exec(): Promise<Array<[Error | null, unknown]>>;
    [cmd: string]: unknown;
  };
  duplicate(): IORedisInstance;
}


const MAX_SCRIPT_CACHE = 1_000;

const BACKGROUND_RECONNECT_INTERVAL_MS = 5_000;

// ─── Adapter ──────────────────────────────────────────────────────────────────

@Injectable()
export class IoRedisAdapter extends RedisAdapter {
  private client!: IORedisInstance;
  private subscriberClient!: IORedisInstance;
  private connecting = false;

  private connectionState: RedisConnectionState = 'connecting';
  private connectedAt?: string;
  private disconnectedAt?: string;
  private reconnectCount = 0;
  private errorCount = 0;

  private subscriberState: RedisConnectionState = 'connecting';
  private subscriberReconnectCount = 0;

  private commandsExecuted   = 0;
  private commandErrors      = 0;
  private publishedMessages  = 0;
  private receivedMessages   = 0;

  private readonly handlerMap    = new Map<string, Set<PubSubHandler>>();
  private readonly subscribedSet = new Set<string>();

  private readonly scriptCache = new Map<string, boolean>();


  private backgroundReconnectTimer: ReturnType<typeof setInterval> | null = null;

  private readonly logger:   IRedisLogger | null;
  private readonly metrics:  IRedisMetricsRecorder | null;
  private readonly safeMode: boolean;
  private readonly options:  RedisModuleOptions;

  constructor(
    @Optional() @Inject(REDIS_MODULE_OPTIONS) options: RedisModuleOptions,
    @Optional() @Inject(REDIS_LOGGER_TOKEN)   logger: IRedisLogger | null = null,
    @Optional() @Inject(REDIS_METRICS_TOKEN)  metrics: IRedisMetricsRecorder | null = null,
  ) {
    super();
    this.options   = options ?? { connection: {} };
    this.logger    = logger ? logger.child('IoRedisAdapter') : null;
    this.metrics   = metrics;
    this.safeMode  = options?.safeMode !== false;
    this.initClients();
  }

  // ─── Lifecycle ────────────────────────────────────────────────────────────

  async onInit(): Promise<void> {
    if (!this.client) this.initClients();
    if (!this.options.connection.lazyConnect) {
      await this.connectWithRetry();
    }
  }

  async onDestroy(): Promise<void> {
    this.clearBackgroundReconnect();
    await this.disconnect();
  }

  private async connectWithRetry(): Promise<void> {
    const maxRetries = this.options.retry?.maxRetries      ?? DEFAULT_MAX_RETRIES;
    const baseDelay  = this.options.retry?.retryDelayMs    ?? DEFAULT_RETRY_DELAY_MS;
    const maxDelay   = this.options.retry?.maxRetryDelayMs ?? DEFAULT_MAX_RETRY_DELAY_MS;
    const exponential = this.options.retry?.exponentialBackoff ?? DEFAULT_RETRY_BACKOFF;

    let lastErr: unknown;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        await this.connect();
        return; // success
      } catch (err) {
        lastErr = err;
        const isLast = attempt >= maxRetries;

        if (isLast) break;

        const delay = calculateRetryDelay(attempt, baseDelay, maxDelay, exponential);
        this.logger?.warn('Redis boot retry', {
          attempt,
          maxRetries,
          delayMs: delay,
          error:   String(err),
        });
        await new Promise((r) => setTimeout(r, delay));
      }
    }

    // All retries exhausted
    if (this.safeMode) {
      this.logger?.warn(
        'Redis unavailable at boot — starting in DEGRADED MODE (L1-only). ' +
        `Background reconnect scheduled every ${BACKGROUND_RECONNECT_INTERVAL_MS}ms.`,
        {
          attempts: maxRetries,
          error:    String(lastErr),
        },
      );
      this.connectionState = 'reconnecting';
      this.scheduleBackgroundReconnect();
    } else {
      // Strict mode: crash on boot failure (explicit operator intent).
      const conn = this.options.connection;
      throw new RedisConnectionError(
        conn.host ?? DEFAULT_REDIS_HOST,
        conn.port ?? DEFAULT_REDIS_PORT,
        lastErr,
      );
    }
  }


  private scheduleBackgroundReconnect(): void {
    if (this.backgroundReconnectTimer) return; // already scheduled

    this.backgroundReconnectTimer = setInterval(async () => {
      if (this.isConnected()) {
        this.clearBackgroundReconnect();
        return;
      }

      try {
        await this.connect();
        this.clearBackgroundReconnect();
        this.logger?.info('Redis reconnected from degraded mode', {
          reconnectCount: this.reconnectCount,
        });
      } catch {
        // Still unavailable — keep polling silently.
        // ioredis client events will log individual errors via attachMainListeners.
      }
    }, BACKGROUND_RECONNECT_INTERVAL_MS);

    if (this.backgroundReconnectTimer.unref) {
      this.backgroundReconnectTimer.unref();
    }
  }

  private clearBackgroundReconnect(): void {
    if (this.backgroundReconnectTimer) {
      clearInterval(this.backgroundReconnectTimer);
      this.backgroundReconnectTimer = null;
    }
  }

  async connect(): Promise<void> {
    if (this.connecting || this.isConnected()) return;
    this.connecting = true;
    try {
      await Promise.all([
        this.client.connect(),
        this.subscriberClient.connect(),
      ]);
    } catch (err) {
      const c = this.options.connection;
      throw new RedisConnectionError(c.host ?? DEFAULT_REDIS_HOST, c.port ?? DEFAULT_REDIS_PORT, err);
    } finally {
      this.connecting = false;
    }
  }

  async disconnect(): Promise<void> {
    try {
      if (this.subscribedSet.size > 0) {
        const channels = [...this.subscribedSet];
        await this.subscriberClient.unsubscribe(...channels).catch(() => {});
        this.handlerMap.clear();
        this.subscribedSet.clear();
      }
      await Promise.all([
        this.client.quit().catch(() => this.client.disconnect()),
        this.subscriberClient.quit().catch(() => this.subscriberClient.disconnect()),
      ]);
      this.connectionState = 'end';
      this.disconnectedAt  = isoNow();
    } catch (err) {
      this.logger?.error('Redis disconnect error', err);
      this.client.disconnect();
      this.subscriberClient.disconnect();
    }
  }

  getConnectionState(): RedisConnectionState { return this.connectionState; }
  isConnected(): boolean { return this.connectionState === 'ready'; }

  getClient(): IORedisInstance { return this.client; }
  getSubscriberClient(): IORedisInstance { return this.subscriberClient; }

  // ─── String commands ──────────────────────────────────────────────────────

  async get(key: string): Promise<string | null> {
    return this.exec('GET', () => this.client.get(key));
  }


  async set(key: string, value: string, options?: RedisSetOptions): Promise<'OK' | null> {
    return this.exec('SET', async () => {
      const ttlSec = options?.ttlSeconds ?? 0;
      const ttlMs  = options?.ttlMs ?? 0;

      if (options?.nx) {
        const result = await this.client.set(key, value, 'NX');
        if (result !== 'OK') return null;
        if (ttlSec > 0)      await this.client.expire(key, ttlSec);
        else if (ttlMs > 0)  await this.client.pexpire(key, ttlMs);
        return 'OK';
      }

      if (options?.xx) {
        if (ttlSec > 0) return this.client.set(key, value, 'EX', ttlSec, 'XX') as Promise<'OK' | null>;
        if (ttlMs  > 0) return this.client.set(key, value, 'PX', ttlMs,  'XX') as Promise<'OK' | null>;
        return this.client.set(key, value, 'XX') as Promise<'OK' | null>;
      }

      if (ttlSec > 0) return this.client.set(key, value, 'EX', ttlSec) as Promise<'OK' | null>;
      if (ttlMs  > 0) return this.client.set(key, value, 'PX', ttlMs)  as Promise<'OK' | null>;
      return this.client.set(key, value) as Promise<'OK'>;
    });
  }

  async del(...keys: string[]): Promise<number> {
    if (keys.length === 0) return 0;
    return this.exec('DEL', () => this.client.del(...keys));
  }

  async exists(...keys: string[]): Promise<number> {
    return this.exec('EXISTS', () => this.client.exists(...keys));
  }

  async expire(key: string, seconds: number): Promise<number> {
    return this.exec('EXPIRE', () => this.client.expire(key, seconds));
  }

  async pexpire(key: string, ms: number): Promise<number> {
    return this.exec('PEXPIRE', () => this.client.pexpire(key, ms));
  }

  async ttl(key: string): Promise<number> {
    return this.exec('TTL', () => this.client.ttl(key));
  }

  async pttl(key: string): Promise<number> {
    return this.exec('PTTL', () => this.client.pttl(key));
  }

  // ─── Hash commands ────────────────────────────────────────────────────────

  async hget(key: string, field: string): Promise<string | null> {
    return this.exec('HGET', () => this.client.hget(key, field));
  }

  async hset(key: string, field: string, value: string): Promise<number> {
    return this.exec('HSET', () => this.client.hset(key, field, value));
  }

  async hmget(key: string, ...fields: string[]): Promise<Array<string | null>> {
    return this.exec('HMGET', () => this.client.hmget(key, ...fields));
  }

  async hmset(key: string, data: Record<string, string>): Promise<'OK'> {
    const pairs: string[] = [];
    for (const [f, v] of Object.entries(data)) pairs.push(f, v);
    return this.exec('HMSET', () =>
      this.client.hmset(key, ...pairs).then(() => 'OK' as const),
    );
  }

  async hdel(key: string, ...fields: string[]): Promise<number> {
    return this.exec('HDEL', () => this.client.hdel(key, ...fields));
  }

  async hgetall(key: string): Promise<Record<string, string> | null> {
    return this.exec('HGETALL', async () => {
      const r = await this.client.hgetall(key);
      return r && Object.keys(r).length > 0 ? r : null;
    });
  }

  async hexists(key: string, field: string): Promise<number> {
    return this.exec('HEXISTS', () => this.client.hexists(key, field));
  }

  // ─── Set commands ─────────────────────────────────────────────────────────

  async sadd(key: string, ...members: string[]): Promise<number> {
    if (members.length === 0) return 0;
    return this.exec('SADD', () => this.client.sadd(key, ...members));
  }

  async srem(key: string, ...members: string[]): Promise<number> {
    if (members.length === 0) return 0;
    return this.exec('SREM', () => this.client.srem(key, ...members));
  }

  async smembers(key: string): Promise<string[]> {
    return this.exec('SMEMBERS', () => this.client.smembers(key));
  }

  async sismember(key: string, member: string): Promise<number> {
    return this.exec('SISMEMBER', () => this.client.sismember(key, member));
  }

  async scard(key: string): Promise<number> {
    return this.exec('SCARD', () => this.client.scard(key));
  }

  // ─── Scan ─────────────────────────────────────────────────────────────────

  async scan(options?: RedisScanOptions): Promise<string[]> {
    return this.exec('SCAN', () => this.doScan(options?.match, options?.count));
  }

  async scanMatch(pattern: string, count?: number): Promise<string[]> {
    return this.exec('SCAN', () => this.doScan(pattern, count));
  }

  /**
   * FIX #4: Hard-cap at MAX_SCAN_KEYS to prevent OOM on large keyspaces.
   */
  private async doScan(match?: string, count?: number): Promise<string[]> {
    const keys: string[] = [];
    let cursor = '0';
    const scanCount = count ?? DEFAULT_SCAN_COUNT;

    do {
      const scanArgs: string[] = ['COUNT', String(scanCount)];
      if (match) scanArgs.unshift('MATCH', match);

      const [nextCursor, batch] = await this.client.scan(cursor, ...scanArgs);
      cursor = nextCursor;

      for (const key of batch) {
        keys.push(key);
        if (keys.length >= MAX_SCAN_KEYS) {
          this.logger?.warn('SCAN truncated at MAX_SCAN_KEYS limit', {
            limit:   MAX_SCAN_KEYS,
            pattern: match ?? '*',
            hint:    'Use scanStream() for keyspaces > 100k',
          });
          return keys;
        }
      }
    } while (cursor !== '0');

    return keys;
  }

  async *scanStream(pattern: string, count = DEFAULT_SCAN_COUNT): AsyncGenerator<string[]> {
    let cursor = '0';
    do {
      const args: string[] = ['MATCH', pattern, 'COUNT', String(count)];
      const [nextCursor, batch] = await this.client.scan(cursor, ...args);
      cursor = nextCursor;
      if (batch.length > 0) yield batch;
    } while (cursor !== '0');
  }

  // ─── Scripting ────────────────────────────────────────────────────────────

  async eval(script: string, numkeys: number, ...args: string[]): Promise<unknown> {
    return this.exec('EVAL', () => this.client.eval(script, numkeys, ...args));
  }

  async scriptLoad(script: string): Promise<string> {
    const digest = await this.exec('SCRIPT LOAD', () => this.client.script('LOAD', script));
    this.setScriptCache(digest, true);
    return digest;
  }

  async evalsha(sha: string, numkeys: number, ...args: string[]): Promise<unknown> {
    return this.exec('EVALSHA', () => this.client.evalsha(sha, numkeys, ...args));
  }


  async evalCached(script: string, numkeys: number, ...args: string[]): Promise<unknown> {
    const digest = sha1(script);

    if (this.scriptCache.get(digest)) {
      try {
        return await this.exec('EVALSHA', () => this.client.evalsha(digest, numkeys, ...args));
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.includes('NOSCRIPT')) throw err;
        this.scriptCache.delete(digest);
      }
    }

    const result = await this.exec('EVAL', () => this.client.eval(script, numkeys, ...args));
    this.setScriptCache(digest, true);
    return result;
  }

  // ─── Pub/Sub ──────────────────────────────────────────────────────────────

  async publish(channel: string, message: string): Promise<number> {
    return this.exec('PUBLISH', async () => {
      const count = await this.client.publish(channel, message);
      this.publishedMessages++;
      this.metrics?.increment(REDIS_METRIC_NAMES.PUBLISH_TOTAL, 1, { channel });
      return count;
    });
  }

  async subscribe(channel: string, handler: PubSubHandler): Promise<PubSubSubscription> {
    try {
      if (!this.handlerMap.has(channel)) this.handlerMap.set(channel, new Set());
      this.handlerMap.get(channel)!.add(handler);

      if (!this.subscribedSet.has(channel)) {
        await this.subscriberClient.subscribe(channel);
        this.subscribedSet.add(channel);
        this.metrics?.increment(REDIS_METRIC_NAMES.SUBSCRIBE_TOTAL, 1, { channel });
        this.logger?.debug('Redis SUBSCRIBE sent', { channel });
      }

      return {
        channel,
        unsubscribe: () => this.unsubscribe(channel, handler),
      };
    } catch (err) {
      throw new RedisPubSubError('subscribe', channel, err);
    }
  }

  async unsubscribe(channel: string, handler: PubSubHandler): Promise<void> {
    try {
      const handlers = this.handlerMap.get(channel);
      if (!handlers) return;
      handlers.delete(handler);

      if (handlers.size === 0) {
        this.handlerMap.delete(channel);
        this.subscribedSet.delete(channel);
        await this.subscriberClient.unsubscribe(channel);
        this.logger?.debug('Redis UNSUBSCRIBE sent', { channel });
      }
    } catch (err) {
      throw new RedisPubSubError('unsubscribe', channel, err);
    }
  }

  // ─── Utility ─────────────────────────────────────────────────────────────

  async ping(): Promise<string> {
    return this.exec('PING', () => this.client.ping());
  }

  async pingMs(): Promise<number> {
    const start = Date.now();
    await this.ping();
    const ms = Date.now() - start;
    this.metrics?.timing(REDIS_METRIC_NAMES.PING_DURATION, ms);
    return ms;
  }

  async pipeline(commands: Array<[string, ...string[]]>): Promise<Array<[Error | null, unknown]>> {
    return this.exec('PIPELINE', async () => {
      const pipe = this.client.pipeline();
      for (const [cmd, ...args] of commands) {
        (pipe as unknown as Record<string, (...a: string[]) => unknown>)[cmd.toLowerCase()](...args);
      }
      return pipe.exec();
    });
  }

  async getStats(): Promise<RedisStats> {
    return {
      commandsExecuted:    this.commandsExecuted,
      commandErrors:       this.commandErrors,
      subscribedChannels:  this.subscribedSet.size,
      publishedMessages:   this.publishedMessages,
      receivedMessages:    this.receivedMessages,
      reconnectCount:      this.reconnectCount,
      connectedAt:         this.connectedAt,
      capturedAt:          isoNow(),
    };
  }

  async getHealthSnapshot(): Promise<RedisHealthSnapshot> {
    let pingMs: number | undefined;
    let status: RedisHealthSnapshot['status'] = 'unavailable';

    if (this.isConnected()) {
      try {
        const t = Date.now();
        await this.client.ping();
        pingMs = Date.now() - t;
        status = 'healthy';
      } catch {
        status = 'degraded';
      }
    } else if (
      this.connectionState === 'reconnecting' ||
      this.backgroundReconnectTimer !== null
    ) {
      // R-H1: degraded mode — in background reconnect loop
      status = 'degraded';
    }

    return {
      status,
      connectionState:  this.connectionState,
      pingMs,
      uptimeMs:         this.connectedAt
        ? Date.now() - new Date(this.connectedAt).getTime()
        : undefined,
      connectedAt:      this.connectedAt,
      disconnectedAt:   this.disconnectedAt,
      reconnectCount:   this.reconnectCount,
      errorCount:       this.errorCount,
      capturedAt:       isoNow(),
    };
  }

  // ─── Private: script cache LRU ────────────────────────────────────────────

  private setScriptCache(digest: string, value: boolean): void {
    if (!this.scriptCache.has(digest) && this.scriptCache.size >= MAX_SCRIPT_CACHE) {
      const oldest = this.scriptCache.keys().next().value as string | undefined;
      if (oldest !== undefined) {
        this.scriptCache.delete(oldest);
      }
    }
    this.scriptCache.set(digest, value);
  }

  // ─── Client initialization ────────────────────────────────────────────────

  private initClients(): void {
    let Redis: new (opts: Record<string, unknown>) => IORedisInstance;
    try {
      const mod = require('ioredis') as { default?: typeof Redis };
      Redis = (mod.default ?? mod) as typeof Redis;
    } catch {
      throw new Error('[RedisModule] ioredis is not installed. Run: npm install ioredis');
    }

    const opts = this.buildIoRedisOptions();
    this.client = new Redis(opts);
    this.subscriberClient = this.client.duplicate();

    this.attachMainListeners();
    this.attachSubscriberListeners();
    this.attachMessageListener();
  }

  private buildIoRedisOptions(): Record<string, unknown> {
    const conn  = this.options.connection;
    const retry = this.options.retry ?? {};
    const maxRetries  = retry.maxRetries        ?? DEFAULT_MAX_RETRIES;
    const baseDelay   = retry.retryDelayMs      ?? DEFAULT_RETRY_DELAY_MS;
    const maxDelay    = retry.maxRetryDelayMs   ?? DEFAULT_MAX_RETRY_DELAY_MS;
    const exponential = retry.exponentialBackoff ?? DEFAULT_RETRY_BACKOFF;

    let attempt = 0;
    const retryStrategy = (times: number): number | null => {
      attempt++;
      if (maxRetries > 0 && attempt > maxRetries) {
        this.logger?.error('Redis max retries exceeded', undefined, { attempts: attempt });
        return null;
      }
      const delay = calculateRetryDelay(times, baseDelay, maxDelay, exponential);
      this.logger?.warn('Redis reconnecting', { attempt: times, delayMs: delay });
      return delay;
    };

    const opts: Record<string, unknown> = {
      host:             conn.host ?? DEFAULT_REDIS_HOST,
      port:             conn.port ?? DEFAULT_REDIS_PORT,
      db:               conn.db   ?? DEFAULT_REDIS_DB,
      connectTimeout:   conn.connectTimeout ?? DEFAULT_CONNECT_TIMEOUT_MS,
      ...(conn.commandTimeout && conn.commandTimeout > 0
        ? { commandTimeout: conn.commandTimeout }
        : {}),
      connectionName:       conn.connectionName ?? DEFAULT_CONNECTION_NAME,
      lazyConnect:          true,
      retryStrategy,
      enableReadyCheck:     true,
      maxRetriesPerRequest: 3,
    };

    if (conn.password)                              opts['password']  = conn.password;
    if (conn.tls)                                   opts['tls']       = conn.tls;
    if (conn.sentinels && conn.sentinelMasterName) {
      opts['sentinels'] = conn.sentinels;
      opts['name']      = conn.sentinelMasterName;
      delete opts['host'];
      delete opts['port'];
    }

    return opts;
  }


  private attachMainListeners(): void {
    const log = this.options.logConnectionEvents !== false;

    this.client.on('connect', () => {
      this.connectionState = 'connect';
      if (log) this.logger?.info('Redis main: connect');
    });

    this.client.on('ready', () => {
      this.connectionState = 'ready';
      this.connectedAt     = isoNow();
      // R-H1: clear background reconnect task if it was running
      this.clearBackgroundReconnect();
      this.metrics?.gauge(REDIS_METRIC_NAMES.CONNECTION_STATE, 1);
      if (log) this.logger?.info('Redis main: ready');
    });

    this.client.on('error', (err: Error) => {
      this.errorCount++;
      if (err.message?.includes('WRONGPASS') || err.message?.includes('NOAUTH')) {
        this.logger?.error('Redis main: AUTH failed', new RedisAuthError(err));
      } else if (log) {
        this.logger?.error('Redis main: error', err);
      }
    });

    this.client.on('close', () => {
      this.connectionState = 'close';
      this.disconnectedAt  = isoNow();
      this.metrics?.gauge(REDIS_METRIC_NAMES.CONNECTION_STATE, 0);
      if (log) this.logger?.warn('Redis main: close');
    });

    this.client.on('reconnecting', () => {
      this.connectionState = 'reconnecting';
      this.reconnectCount++;
      // R-M1: Invalidate script cache on main reconnect.
      // Redis may have been restarted and lost all loaded scripts.
      this.scriptCache.clear();
      this.metrics?.increment(REDIS_METRIC_NAMES.RECONNECT_TOTAL);
      if (log) this.logger?.warn('Redis main: reconnecting', { attempt: this.reconnectCount });
    });

    this.client.on('end', () => {
      this.connectionState = 'end';
      if (log) this.logger?.warn('Redis main: end');
    });
  }


  private attachSubscriberListeners(): void {
    const log = this.options.logConnectionEvents !== false;

    this.subscriberClient.on('connect', () => {
      this.subscriberState = 'connect';
      if (log) this.logger?.info('Redis subscriber: connect');
    });

    this.subscriberClient.on('ready', () => {
      this.subscriberState = 'ready';
      if (log) this.logger?.info('Redis subscriber: ready');
    });

    this.subscriberClient.on('error', (err: Error) => {
      if (log) this.logger?.error('Redis subscriber: error', err);
    });

    this.subscriberClient.on('close', () => {
      this.subscriberState = 'close';
      if (log) this.logger?.warn('Redis subscriber: close');
    });

    this.subscriberClient.on('reconnecting', () => {
      this.subscriberState = 'reconnecting';
      this.subscriberReconnectCount++;
      if (log) this.logger?.warn('Redis subscriber: reconnecting', {
        attempt: this.subscriberReconnectCount,
      });
    });

    this.subscriberClient.on('end', () => {
      this.subscriberState = 'end';
      if (log) this.logger?.warn('Redis subscriber: end');
    });
  }

  private attachMessageListener(): void {
    const dispatch = (channel: string, rawMessage: string) => {
      this.receivedMessages++;
      const handlers = this.handlerMap.get(channel);
      if (!handlers || handlers.size === 0) return;

      let parsed: unknown;
      try   { parsed = JSON.parse(rawMessage); }
      catch { parsed = rawMessage; }

      for (const handler of handlers) {
        try { handler(channel, parsed); }
        catch (err) { this.logger?.error('Pub/Sub message handler threw', err, { channel }); }
      }
    };

    (this.subscriberClient as unknown as {
      on(event: 'message', h: (c: string, m: string) => void): void;
    }).on('message', dispatch);
  }

  // ─── Safe execution wrapper ───────────────────────────────────────────────

  private async exec<T>(command: string, fn: () => Promise<T>): Promise<T> {
    const start = Date.now();
    try {
      const result = await fn();
      this.commandsExecuted++;
      this.metrics?.timing(REDIS_METRIC_NAMES.COMMAND_DURATION, Date.now() - start, { command });
      this.metrics?.increment(REDIS_METRIC_NAMES.COMMANDS_TOTAL, 1, { command });
      return result;
    } catch (err) {
      this.commandErrors++;
      this.metrics?.increment(REDIS_METRIC_NAMES.COMMAND_ERRORS, 1, { command });
      const wrapped = new RedisCommandError(command, err);
      this.logger?.error('Redis command failed', wrapped, { command });
      throw wrapped;
    }
  }
}
