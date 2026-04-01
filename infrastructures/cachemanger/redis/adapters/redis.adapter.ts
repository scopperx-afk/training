/**
 * adapters/redis.adapter.ts
 * Abstract class — DI token + base contract.
 */

import { IRedisAdapter } from '../redis.interface';
import {
  RedisConnectionState, RedisHealthSnapshot, RedisSetOptions,
  RedisScanOptions, RedisStats, PubSubHandler, PubSubSubscription,
} from '../redis.types';

export abstract class RedisAdapter implements IRedisAdapter {
  abstract connect(): Promise<void>;
  abstract disconnect(): Promise<void>;
  abstract getConnectionState(): RedisConnectionState;
  abstract isConnected(): boolean;

  abstract get(key: string): Promise<string | null>;
  abstract set(key: string, value: string, options?: RedisSetOptions): Promise<'OK' | null>;
  abstract del(...keys: string[]): Promise<number>;
  abstract exists(...keys: string[]): Promise<number>;
  abstract expire(key: string, seconds: number): Promise<number>;
  abstract pexpire(key: string, milliseconds: number): Promise<number>;
  abstract ttl(key: string): Promise<number>;
  abstract pttl(key: string): Promise<number>;

  abstract hget(key: string, field: string): Promise<string | null>;
  abstract hset(key: string, field: string, value: string): Promise<number>;
  abstract hmget(key: string, ...fields: string[]): Promise<Array<string | null>>;
  abstract hmset(key: string, data: Record<string, string>): Promise<'OK'>;
  abstract hdel(key: string, ...fields: string[]): Promise<number>;
  abstract hgetall(key: string): Promise<Record<string, string> | null>;
  abstract hexists(key: string, field: string): Promise<number>;

  abstract sadd(key: string, ...members: string[]): Promise<number>;
  abstract srem(key: string, ...members: string[]): Promise<number>;
  abstract smembers(key: string): Promise<string[]>;
  abstract sismember(key: string, member: string): Promise<number>;
  abstract scard(key: string): Promise<number>;

  abstract scan(options?: RedisScanOptions): Promise<string[]>;
  abstract scanMatch(pattern: string, count?: number): Promise<string[]>;

  abstract eval(script: string, numkeys: number, ...args: string[]): Promise<unknown>;
  abstract scriptLoad(script: string): Promise<string>;
  abstract evalsha(sha: string, numkeys: number, ...args: string[]): Promise<unknown>;

  abstract publish(channel: string, message: string): Promise<number>;
  abstract subscribe(channel: string, handler: PubSubHandler): Promise<PubSubSubscription>;
  abstract unsubscribe(channel: string, handler: PubSubHandler): Promise<void>;

  abstract ping(): Promise<string>;
  abstract pingMs(): Promise<number>;
  abstract pipeline(commands: Array<[string, ...string[]]>): Promise<Array<[Error | null, unknown]>>;
  abstract getStats(): Promise<RedisStats>;
  abstract getHealthSnapshot(): Promise<RedisHealthSnapshot>;

  onInit?():    void | Promise<void>;
  onDestroy?(): void | Promise<void>;
}
