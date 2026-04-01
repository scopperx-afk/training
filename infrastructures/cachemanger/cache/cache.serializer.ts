import { Injectable, Inject, Optional } from '@nestjs/common';
import { CACHE_MODULE_OPTIONS, CACHE_SERIALIZER_TOKEN } from './cache.constants';
import { CacheModuleOptions } from './cache.types';

export interface ICacheSerializer {
  /** Human-readable name — logged on init for observability. */
  readonly name: string;

  /**
   * Serialize a cache value to a string for storage.
   * Must NEVER throw — return a fallback sentinel on error.
   */
  serialize(value: unknown): string;

  /**
   * Deserialize a raw string back to the original type.
   * Must NEVER throw — return undefined on parse failure.
   */
  deserialize<T>(raw: string): T | undefined;
}

@Injectable()
export class JsonCacheSerializer implements ICacheSerializer {
  readonly name = 'JSON';

  serialize(value: unknown): string {
    try {
      return JSON.stringify(value, jsonReplacer);
    } catch {
      // Circular reference or otherwise unserializable — store a sentinel
      return JSON.stringify({ __unserializable: true, type: typeof value });
    }
  }

  deserialize<T>(raw: string): T | undefined {
    try {
      return JSON.parse(raw, jsonReviver) as T;
    } catch {
      return undefined;
    }
  }
}

// ─── JSON replacer / reviver ──────────────────────────────────────────────────

function jsonReplacer(this: unknown, key: string, value: unknown): unknown {
  if (typeof value === 'bigint') {
    return { __bigint: value.toString() };
  }

  if (typeof value === 'undefined') {
    return null;
  }

  if (value instanceof Error) {
    return { __error: true, name: value.name, message: value.message };
  }

  if (value instanceof Date) {
    return { __date: value.toISOString() };
  }

  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(value)) {
    return { __buffer: value.toString('base64') };
  }

  if (value instanceof Uint8Array) {
    return { __uint8array: Buffer.from(value).toString('base64') };
  }

  if (value instanceof Map) {
    return { __map: [...value.entries()] };
  }

  if (value instanceof Set) {
    return { __set: [...value.values()] };
  }

  return value;
}

function jsonReviver(_key: string, value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;

  const obj = value as Record<string, unknown>;

  if ('__bigint' in obj && typeof obj.__bigint === 'string') {
    return BigInt(obj.__bigint);
  }

  if ('__date' in obj && typeof obj.__date === 'string') {
    return new Date(obj.__date);
  }

  if ('__buffer' in obj && typeof obj.__buffer === 'string') {
    return typeof Buffer !== 'undefined'
      ? Buffer.from(obj.__buffer, 'base64')
      : Uint8Array.from(atob(obj.__buffer), (c) => c.charCodeAt(0));
  }

  if ('__uint8array' in obj && typeof obj.__uint8array === 'string') {
    return Uint8Array.from(atob(obj.__uint8array), (c) => c.charCodeAt(0));
  }

  if ('__map' in obj && Array.isArray(obj.__map)) {
    return new Map(obj.__map as [unknown, unknown][]);
  }

  if ('__set' in obj && Array.isArray(obj.__set)) {
    return new Set(obj.__set);
  }

  return value;
}

@Injectable()
export class CacheSerializerService {
  private readonly serializer: ICacheSerializer;

  constructor(
    @Optional()
    @Inject(CACHE_SERIALIZER_TOKEN)
    customSerializer: ICacheSerializer | null = null,

    @Optional()
    @Inject(CACHE_MODULE_OPTIONS)
    _options: CacheModuleOptions = {},
  ) {
    this.serializer = customSerializer ?? new JsonCacheSerializer();
  }

  get name(): string {
    return this.serializer.name;
  }

  serialize(value: unknown): string {
    return this.serializer.serialize(value);
  }

  deserialize<T>(raw: string): T | undefined {
    return this.serializer.deserialize<T>(raw);
  }
}
