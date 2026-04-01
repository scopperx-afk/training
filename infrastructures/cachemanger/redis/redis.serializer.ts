import { Injectable, Optional } from '@nestjs/common';
import { safeJsonStringify, safeJsonParse } from './redis.utils';
import { RedisSerializationError } from './redis.errors';

// ─── Contract ─────────────────────────────────────────────────────────────────

export interface IRedisSerializer {
  readonly name: string;
  serialize(value: unknown, key?: string): string;
  deserialize<T>(raw: string, key?: string): T | undefined;
}

// ─── Default JSON Serializer ──────────────────────────────────────────────────

@Injectable()
export class RedisJsonSerializer implements IRedisSerializer {
  readonly name = 'RedisJsonSerializer';

  serialize(value: unknown, key?: string): string {
    const result = safeJsonStringify(value);
    if (!result) throw new RedisSerializationError(key ?? '<unknown>');
    return result;
  }

  deserialize<T>(raw: string, _key?: string): T | undefined {
    return safeJsonParse<T>(raw);
  }
}

// ─── Service ─────────────────────────────────────────────────────────────────

@Injectable()
export class RedisSerializerService {
  constructor(
    @Optional()
    private readonly serializer: IRedisSerializer = new RedisJsonSerializer(),
  ) {}

  get name(): string {
    return this.serializer.name;
  }

  serialize(value: unknown, key?: string): string {
    return this.serializer.serialize(value, key);
  }

  deserialize<T>(raw: string, key?: string): T | undefined {
    return this.serializer.deserialize<T>(raw, key);
  }
}
