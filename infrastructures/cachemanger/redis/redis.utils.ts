import { createHash } from 'crypto';

// ─── Key Utilities ────────────────────────────────────────────────────────────

export function buildRedisKey(prefix: string, ...segments: string[]): string {
  return [prefix, ...segments].map((s) => s.trim()).filter(Boolean).join('');
}

export function buildTagKey(prefix: string, tag: string): string {
  return `${prefix}__tag__:${tag}`;
}
export function globToRedisPattern(glob: string, prefix: string): string {
  const redisGlob = glob
    .replace(/\*\*/g, '\x00DOUBLE\x00')
    .replace(/\*/g,   '*')
    .replace(/\x00DOUBLE\x00/g, '*')
    .replace(/\?/g,   '?');
  return `${prefix}${redisGlob}`;
}

export function matchesGlob(key: string, pattern: string): boolean {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '\x00DOUBLE\x00')
    .replace(/\*/g,   '[^:]*')
    .replace(/\?/g,   '[^:]')
    .replace(/\x00DOUBLE\x00/g, '.*');
  return new RegExp(`^${escaped}$`).test(key);
}

// ─── Serialization ────────────────────────────────────────────────────────────

export function safeJsonStringify(value: unknown): string {
  try {
    return JSON.stringify(value, jsonReplacer);
  } catch {
    return JSON.stringify({ __unserializable: true, type: typeof value });
  }
}

export function safeJsonParse<T>(raw: string): T | undefined {
  try {
    return JSON.parse(raw, jsonReviver) as T;
  } catch {
    return undefined;
  }
}

function jsonReplacer(_key: string, value: unknown): unknown {
  if (typeof value === 'bigint')                                   return { __bigint: value.toString() };
  if (typeof value === 'undefined')                                return null;
  if (value instanceof Error)                                      return { __error: true, name: value.name, message: value.message };
  if (value instanceof Date)                                       return { __date: value.toISOString() };
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(value))     return { __buffer: value.toString('base64') };
  if (value instanceof Map)                                        return { __map: [...value.entries()] };
  if (value instanceof Set)                                        return { __set: [...value.values()] };
  return value;
}

function jsonReviver(_key: string, value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  const obj = value as Record<string, unknown>;
  if ('__bigint'  in obj && typeof obj.__bigint  === 'string') return BigInt(obj.__bigint);
  if ('__date'    in obj && typeof obj.__date    === 'string') return new Date(obj.__date);
  if ('__buffer'  in obj && typeof obj.__buffer  === 'string') {
    return typeof Buffer !== 'undefined'
      ? Buffer.from(obj.__buffer as string, 'base64')
      : obj;
  }
  if ('__map' in obj && Array.isArray(obj.__map)) return new Map(obj.__map as [unknown, unknown][]);
  if ('__set' in obj && Array.isArray(obj.__set)) return new Set(obj.__set);
  return value;
}

// ─── TTL Utilities ────────────────────────────────────────────────────────────

export function ttlToSeconds(ttlMs?: number): number {
  if (!ttlMs || ttlMs <= 0) return 0;
  return Math.ceil(ttlMs / 1000);
}

export function pttlToMs(pttl: number): number | undefined {
  if (pttl === -2) return 0;
  if (pttl === -1) return undefined;
  return pttl;
}

// ─── Retry Utilities ──────────────────────────────────────────────────────────

export function calculateRetryDelay(
  attempt:     number,
  baseMs:      number,
  maxMs:       number,
  exponential: boolean,
): number {
  const delay = exponential
    ? Math.min(baseMs * Math.pow(2, attempt - 1), maxMs)
    : Math.min(baseMs * attempt, maxMs);
  return delay;
}

// ─── Script Hashing (FIX #3) ─────────────────────────────────────────────────

export function sha1(script: string): string {
  return createHash('sha1').update(script).digest('hex');
}

// ─── Channel Utilities ────────────────────────────────────────────────────────

export function buildChannel(prefix: string, channel: string): string {
  if (!prefix || channel.startsWith(prefix)) return channel;
  return `${prefix}${channel}`;
}

// ─── Timestamp ────────────────────────────────────────────────────────────────

export function isoNow(): string {
  return new Date().toISOString();
}
