import { createHash } from 'crypto';
import { ICacheEntry } from './cache.interface';
import {
  CacheKey,
  CacheTag,
  TtlSeconds,
  CacheSetOptions,
  CacheEntryMetadata,
} from './cache.types';
import {
  CACHE_KEY_SEPARATOR,
  MAX_KEY_LENGTH,
  DEFAULT_TTL_SECONDS,
} from './cache.constants';

// ─── Key Builders ─────────────────────────────────────────────────────────────

/**
 * buildCacheKey(...segments)
 *
 * Constructs a typed CacheKey from one or more segments joined by ':'.
 * Validates each segment in non-production environments.
 *
 * Examples:
 *   buildCacheKey('users', 'profile', userId)   → 'users:profile:abc123'
 *   buildCacheKey('feed', 'home', userId, 'p1') → 'feed:home:abc123:p1'
 */
export function buildCacheKey(...segments: (string | number)[]): CacheKey {
  const key = segments
    .map((s) => String(s).trim())
    .filter(Boolean)
    .join(CACHE_KEY_SEPARATOR);

  validateCacheKey(key);
  return key as CacheKey;
}

/**
 * hashCacheKey(value)
 *
 * Hashes a potentially long or unsafe value into a safe fixed-length key segment.
 * Useful for caching by URL, complex query objects, etc.
 *
 * Example:
 *   buildCacheKey('search', hashCacheKey(complexQueryObject))
 */
export function hashCacheKey(value: unknown): string {
  const str = typeof value === 'string' ? value : safeSerializeValue(value);
  return createHash('sha256').update(str).digest('hex').slice(0, 16);
}

// ─── Tag Builders ─────────────────────────────────────────────────────────────

/**
 * buildCacheTag(...segments)
 *
 * Constructs a typed CacheTag from one or more segments joined by ':'.
 *
 * Examples:
 *   buildCacheTag('user', userId)     → 'user:abc123'
 *   buildCacheTag('product', 'sku-1') → 'product:sku-1'
 */
export function buildCacheTag(...segments: (string | number)[]): CacheTag {
  const tag = segments
    .map((s) => String(s).trim())
    .filter(Boolean)
    .join(CACHE_KEY_SEPARATOR);

  return tag as CacheTag;
}

// ─── Key Validation ───────────────────────────────────────────────────────────

export function validateCacheKey(key: string): void {
  // ── Always enforced (production + development) ────────────────────────────
  if (!key || key.trim().length === 0) {
    throw new Error('[CacheModule] Cache key must not be empty.');
  }

  if (Buffer.byteLength(key, 'utf8') > MAX_KEY_LENGTH) {
    throw new Error(
      `[CacheModule] Cache key exceeds maximum length of ${MAX_KEY_LENGTH} bytes: "${key.slice(0, 60)}…"`,
    );
  }

  // ── Dev-only checks (skipped in production to avoid perf overhead) ────────
  if (process.env['NODE_ENV'] !== 'production') {
    if (key.includes('\x00') || key.includes('\u0000')) {
      throw new Error(
        `[CacheModule] Cache key must not contain null bytes: "${key.slice(0, 60)}"`,
      );
    }

    if (/[\r\n]/.test(key)) {
      throw new Error(
        `[CacheModule] Cache key must not contain newline characters: "${key.slice(0, 60)}"`,
      );
    }
  }
}

// ─── Options Normalisation ────────────────────────────────────────────────────

/**
 * normalizeCacheOptions(options, moduleDefaults)
 *
 * Merges per-call options with module-level defaults.
 * Applies maxTtlSeconds cap silently if configured.
 */
export function normalizeCacheOptions(
  options:  CacheSetOptions | undefined,
  defaults: { defaultTtlSeconds?: TtlSeconds; maxTtlSeconds?: TtlSeconds },
): Required<Pick<CacheSetOptions, 'ttlSeconds'>> & Omit<CacheSetOptions, 'ttlSeconds'> {
  let ttlSeconds = options?.ttlSeconds ?? defaults.defaultTtlSeconds ?? DEFAULT_TTL_SECONDS;

  if (
    defaults.maxTtlSeconds &&
    defaults.maxTtlSeconds > 0 &&
    ttlSeconds > defaults.maxTtlSeconds
  ) {
    ttlSeconds = defaults.maxTtlSeconds;
  }

  return {
    ttlSeconds,
    tags:     options?.tags,
    metadata: options?.metadata,
    skipL1:   options?.skipL1,
  };
}

// ─── TTL / Expiry ─────────────────────────────────────────────────────────────

/**
 * computeExpiresAt(ttlSeconds, from?)
 *
 * Returns the ISO-8601 expiry timestamp for a given TTL.
 * Returns undefined if ttlSeconds is 0 or falsy (no expiry).
 */
export function computeExpiresAt(
  ttlSeconds: TtlSeconds | undefined,
  from:       Date = new Date(),
): string | undefined {
  if (!ttlSeconds || ttlSeconds <= 0) return undefined;
  return new Date(from.getTime() + ttlSeconds * 1_000).toISOString();
}

/**
 * isExpired(entry)
 *
 * Returns true if the entry has a defined expiresAt that is in the past.
 * An entry with no expiresAt never expires.
 */
export function isExpired(entry: Pick<ICacheEntry, 'expiresAt'>): boolean {
  if (!entry.expiresAt) return false;
  return Date.now() >= new Date(entry.expiresAt).getTime();
}

/**
 * remainingTtlMs(entry)
 *
 * Returns the number of milliseconds until the entry expires.
 * Returns Infinity for entries with no TTL.
 * Returns 0 (or negative) for already-expired entries.
 */
export function remainingTtlMs(entry: Pick<ICacheEntry, 'expiresAt'>): number {
  if (!entry.expiresAt) return Infinity;
  return new Date(entry.expiresAt).getTime() - Date.now();
}

/**
 * remainingTtlSeconds(entry)
 *
 * Converts remainingTtlMs to whole seconds (floor).
 * Uses Math.floor — not Math.ceil — so the returned TTL never exceeds
 * the true remaining time. ceil would grant an extra second of life to an
 * entry that is, e.g., 100ms from expiry, causing stale data to be read.
 * Returns 0 for expired entries, undefined for entries with no TTL.
 */
export function remainingTtlSeconds(
  entry: Pick<ICacheEntry, 'expiresAt'>,
): TtlSeconds | undefined {
  if (!entry.expiresAt) return undefined;
  const ms = remainingTtlMs(entry);
  return Math.max(0, Math.floor(ms / 1_000));
}

// ─── Pattern Matching ─────────────────────────────────────────────────────────

/**
 * globToRegex(pattern)
 *
 * Converts a glob-style cache key pattern to a RegExp.
 *
 * Supported wildcards:
 *   **  — any characters including ':' separators (cross-segment)
 *   *   — any characters except ':' (within a single namespace segment)
 *   ?   — any single character except ':'
 *
 * Examples:
 *   'users:*'          → /^users:[^:]*$/
 *   'users:**'         → /^users:.+$/
 *   'feed:home:*:p1'   → /^feed:home:[^:]*:p1$/
 *   'product:??:price' → /^product:[^:][^:]:price$/
 */
export function globToRegex(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g,  '\x00DOUBLESTAR\x00')
    .replace(/\*/g,    '[^:]*')
    .replace(/\?/g,    '[^:]')
    .replace(/\x00DOUBLESTAR\x00/g, '.*');

  return new RegExp(`^${escaped}$`);
}

/**
 * matchesPattern(key, pattern)
 *
 * Returns true if the given CacheKey matches the glob pattern.
 */
export function matchesPattern(key: CacheKey, pattern: string): boolean {
  try {
    return globToRegex(pattern).test(key);
  } catch {
    return false;
  }
}

/**
 * filterKeysByPattern(keys, pattern)
 *
 * Returns only the keys that match the given glob pattern.
 */
export function filterKeysByPattern(keys: CacheKey[], pattern: string): CacheKey[] {
  try {
    const re = globToRegex(pattern);
    return keys.filter((k) => re.test(k));
  } catch {
    return [];
  }
}

// ─── Serialisation ────────────────────────────────────────────────────────────

/**
 * safeSerializeValue(value)
 *
 * Best-effort JSON serialisation — never throws.
 * Handles: BigInt → string, undefined → null, Error → {name, message},
 * circular references → fallback sentinel.
 *
 * NOTE: Class instances and functions lose type information on round-trip.
 * Prefer plain objects / primitives as cache values.
 */
export function safeSerializeValue(value: unknown): string {
  try {
    return JSON.stringify(value, valueReplacer);
  } catch {
    return JSON.stringify({ __unserializable: true, type: typeof value });
  }
}

/**
 * safeDeserializeValue<T>(raw)
 *
 * Best-effort JSON deserialisation — never throws.
 * Returns undefined on parse failure.
 */
export function safeDeserializeValue<T>(raw: string): T | undefined {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

function valueReplacer(_key: string, value: unknown): unknown {
  if (typeof value === 'bigint') return { __bigint: value.toString() };
  if (typeof value === 'undefined') return null;
  if (value instanceof Error)    return { __error: true, name: value.name, message: value.message };
  return value;
}

// ─── Metadata Helpers ─────────────────────────────────────────────────────────

/**
 * mergeCacheMetadata(base, override)
 *
 * Shallow-merges two metadata objects. override wins on key conflicts.
 * Never mutates inputs. Returns undefined if both are empty.
 */
export function mergeCacheMetadata(
  base?:     CacheEntryMetadata,
  override?: CacheEntryMetadata,
): CacheEntryMetadata | undefined {
  if (!base && !override) return undefined;
  if (!base)     return { ...override };
  if (!override) return { ...base };
  return { ...base, ...override };
}

// ─── Timestamp ────────────────────────────────────────────────────────────────

export function isoNow(): string {
  return new Date().toISOString();
}
