import {
  RedisConnectionState, RedisHealthSnapshot, RedisSetOptions,
  RedisScanOptions, RedisStats, PubSubHandler, PubSubSubscription,
} from './redis.types';

// ─── Core Adapter Contract ────────────────────────────────────────────────────

export interface IRedisAdapter {
  // Connection
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  getConnectionState(): RedisConnectionState;
  isConnected(): boolean;

  // String
  get(key: string): Promise<string | null>;
  set(key: string, value: string, options?: RedisSetOptions): Promise<'OK' | null>;
  del(...keys: string[]): Promise<number>;
  exists(...keys: string[]): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
  pexpire(key: string, milliseconds: number): Promise<number>;
  ttl(key: string): Promise<number>;
  pttl(key: string): Promise<number>;

  // Hash
  hget(key: string, field: string): Promise<string | null>;
  hset(key: string, field: string, value: string): Promise<number>;
  hmget(key: string, ...fields: string[]): Promise<Array<string | null>>;
  hmset(key: string, data: Record<string, string>): Promise<'OK'>;
  hdel(key: string, ...fields: string[]): Promise<number>;
  hgetall(key: string): Promise<Record<string, string> | null>;
  hexists(key: string, field: string): Promise<number>;

  // Set
  sadd(key: string, ...members: string[]): Promise<number>;
  srem(key: string, ...members: string[]): Promise<number>;
  smembers(key: string): Promise<string[]>;
  sismember(key: string, member: string): Promise<number>;
  scard(key: string): Promise<number>;

  // Scan — NEVER uses blocking KEYS command
  scan(options?: RedisScanOptions): Promise<string[]>;
  scanMatch(pattern: string, count?: number): Promise<string[]>;

  // Scripting — FIX #3: evalsha for script caching
  eval(script: string, numkeys: number, ...args: string[]): Promise<unknown>;
  scriptLoad(script: string): Promise<string>;
  evalsha(sha: string, numkeys: number, ...args: string[]): Promise<unknown>;

  // Pub/Sub — uses dedicated subscriber connection
  publish(channel: string, message: string): Promise<number>;
  subscribe(channel: string, handler: PubSubHandler): Promise<PubSubSubscription>;
  unsubscribe(channel: string, handler: PubSubHandler): Promise<void>;

  // Utility
  ping(): Promise<string>;
  pingMs(): Promise<number>;
  pipeline(commands: Array<[string, ...string[]]>): Promise<Array<[Error | null, unknown]>>;
  getStats(): Promise<RedisStats>;
  getHealthSnapshot(): Promise<RedisHealthSnapshot>;
}

// ─── Logger Interface ─────────────────────────────────────────────────────────

export interface IRedisLogger {
  info(message: string,  metadata?: Record<string, unknown>): void;
  warn(message: string,  metadata?: Record<string, unknown>): void;
  error(message: string, error?: unknown, metadata?: Record<string, unknown>): void;
  debug(message: string, metadata?: Record<string, unknown>): void;
  child(context: string): IRedisLogger;
}

// ─── Metrics Interface ────────────────────────────────────────────────────────

export interface IRedisMetricsRecorder {
  increment(metric: string, value?: number, labels?: Record<string, string>): void;
  timing(metric: string, durationMs: number, labels?: Record<string, string>): void;
  gauge(metric: string, value: number, labels?: Record<string, string>): void;
}
