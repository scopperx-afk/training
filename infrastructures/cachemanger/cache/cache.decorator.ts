import {
  Injectable,
  ExecutionContext,
  CallHandler,
  NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { Reflector }         from '@nestjs/core';
import { Observable, from, of } from 'rxjs';
import { switchMap, tap }    from 'rxjs/operators';
import { CacheService }      from './cache.service';
import { CacheKey, CacheTag, TtlSeconds, CacheSetOptions } from './cache.types';
import { buildCacheKey }     from './cache.utils';

// ─── Metadata keys ────────────────────────────────────────────────────────────

export const CACHEABLE_METADATA_KEY        = 'cache:cacheable';
export const INVALIDATE_CACHE_METADATA_KEY = 'cache:invalidate';
export const HTTP_CACHE_OPTIONS_KEY        = 'cache:http_options';

// ─── Symbol used to store the resolved CacheService on the instance ───────────

/**
 * Private symbol used internally by @Cacheable and @InvalidateCache.
 *
 * WHY a symbol and not a string property name?
 *
 * The previous implementation relied on `this.cacheService` — a public
 * string-named property on the decorated class. That breaks in three ways:
 *
 *   1. Name collision: any class that names a property 'cacheService' for
 *      a different purpose silently gets cache behaviour attached to it.
 *
 *   2. No type enforcement: TypeScript cannot verify at compile time that
 *      the property holds a CacheService — any runtime shape will pass.
 *
 *   3. Refactor fragility: renaming the injected property from `cacheService`
 *      to `cache` breaks every decorator on that class silently at runtime.
 *
 * A private Symbol eliminates all three problems:
 *   - It cannot be named by accident (namespace collision is impossible).
 *   - It is invisible to consumers — not enumerable, not stringifiable.
 *   - Resolution happens once at first call and is cached on the instance
 *     under this symbol, so lookup cost is O(1) after the first call.
 */
const CACHE_SVC_SYMBOL = Symbol('__cacheService__');

// ─── Internal resolver ────────────────────────────────────────────────────────


function resolveCacheService(instance: Record<string | symbol, unknown>): CacheService | null {
  // Fast path: already resolved and cached on this instance
  const cached = instance[CACHE_SVC_SYMBOL];
  if (cached instanceof CacheService) return cached;
  if (cached === null) return null; // previously resolved as not-found

  // Scan own properties for a CacheService instance
  for (const key of Object.getOwnPropertyNames(instance)) {
    const value = instance[key];
    if (value instanceof CacheService) {
      // Cache the result for all future calls on this instance
      Object.defineProperty(instance, CACHE_SVC_SYMBOL, {
        value,
        writable:     false,
        enumerable:   false,
        configurable: false,
      });
      return value;
    }
  }

  // Not found — cache the negative result to avoid repeated scanning
  Object.defineProperty(instance, CACHE_SVC_SYMBOL, {
    value:        null,
    writable:     false,
    enumerable:   false,
    configurable: false,
  });
  return null;
}

// ─── @Cacheable ───────────────────────────────────────────────────────────────

export function Cacheable(options: CacheableOptions): MethodDecorator {
  return (
    target:      object,
    propertyKey: string | symbol,
    descriptor:  PropertyDescriptor,
  ): PropertyDescriptor => {
    const original = descriptor.value as (...args: unknown[]) => Promise<unknown>;

    descriptor.value = async function (this: Record<string | symbol, unknown>, ...args: unknown[]) {
      const svc = resolveCacheService(this);

      // Graceful degradation: no CacheService found → run normally
      if (!svc) return original.apply(this, args);

      const key  = options.keyBuilder(...args);
      const tags = options.tags?.(...args);

      return svc.getOrSet(
        key,
        () => original.apply(this, args) as Promise<unknown>,
        {
          ttlSeconds: options.ttlSeconds,
          tags,
          metadata:   options.metadata?.(...args),
        },
      );
    };

    Reflect.defineMetadata(CACHEABLE_METADATA_KEY, options, target.constructor, propertyKey);
    return descriptor;
  };
}

export interface CacheableOptions {
  /**
   * Builds the CacheKey from the method's runtime arguments.
   *
   * Example:
   *   keyBuilder: (id: string) => buildCacheKey('products', id)
   *
   * Keep keyBuilders pure and deterministic — same args must always produce
   * the same key. Side effects in keyBuilders are not supported.
   */
  keyBuilder: (...args: unknown[]) => CacheKey;

  /** TTL in seconds. Omit to use the module defaultTtlSeconds. */
  ttlSeconds?: TtlSeconds;

  /**
   * Computes tags from the method's arguments for bulk invalidation.
   *
   * Example:
   *   tags: (id: string) => [buildCacheTag('product', id)]
   */
  tags?: (...args: unknown[]) => CacheTag[];

  /**
   * Computes arbitrary metadata from the method's arguments.
   * Stored with the cache entry — useful for audit and diagnostics.
   * Do NOT store secrets (tokens, passwords) in metadata.
   */
  metadata?: (...args: unknown[]) => Record<string, unknown>;
}

// ─── @InvalidateCache ─────────────────────────────────────────────────────────

export function InvalidateCache(options: InvalidateCacheOptions): MethodDecorator {
  return (
    target:      object,
    propertyKey: string | symbol,
    descriptor:  PropertyDescriptor,
  ): PropertyDescriptor => {
    const original = descriptor.value as (...args: unknown[]) => Promise<unknown>;

    descriptor.value = async function (this: Record<string | symbol, unknown>, ...args: unknown[]) {
      // Run the original method first — invalidation only happens on success
      const result = await original.apply(this, args);

      const svc = resolveCacheService(this);
      if (!svc) return result;

      // Invalidate after success — any failure here is swallowed
      try {
        const argsAndResult = [...args, result];

        if (options.keys) {
          const keys = options.keys(...argsAndResult);
          if (keys.length > 0) await svc.deleteMany(keys);
        }

        if (options.tags) {
          const tags = options.tags(...argsAndResult);
          await Promise.all(tags.map((tag) => svc.invalidateByTag(tag)));
        }

        if (options.patterns) {
          const patterns = options.patterns(...argsAndResult);
          await Promise.all(patterns.map((p) => svc.invalidateByPattern(p)));
        }
      } catch {
        // Invalidation failure must NEVER propagate to the caller
      }

      return result;
    };

    Reflect.defineMetadata(INVALIDATE_CACHE_METADATA_KEY, options, target.constructor, propertyKey);
    return descriptor;
  };
}

export interface InvalidateCacheOptions {
  /**
   * Computes specific keys to delete.
   * Receives (...methodArgs, methodResult) — result is the last element.
   */
  keys?: (...argsAndResult: unknown[]) => CacheKey[];

  /**
   * Computes tags to invalidate.
   * All entries tagged with each tag are deleted atomically.
   */
  tags?: (...argsAndResult: unknown[]) => CacheTag[];

  /**
   * Computes glob patterns to delete matching keys.
   * Patterns use the same syntax as CacheService.invalidateByPattern().
   */
  patterns?: (...argsAndResult: unknown[]) => string[];
}

@Injectable()
export class CacheInterceptor implements NestInterceptor {
  constructor(
    private readonly cacheService: CacheService,
    private readonly reflector:    Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<{
      url?:     string;
      method?:  string;
      headers?: Record<string, string | string[] | undefined>;
    }>();

    // ── Only cache GET requests ──────────────────────────────────────────────
    if (!req || req.method !== 'GET') return next.handle();

    // ── Respect Cache-Control: no-store / no-cache from the client ───────────
    const cacheControl = req.headers?.['cache-control'] ?? '';
    const noStore = Array.isArray(cacheControl)
      ? cacheControl.some((v) => /no-store|no-cache/.test(v))
      : /no-store|no-cache/.test(cacheControl);
    if (noStore) return next.handle();

    const options = this.reflector.get<HttpCacheConfig | undefined>(
      HTTP_CACHE_OPTIONS_KEY,
      context.getHandler(),
    );

    // ── Auth safety — skip by default for authenticated requests ─────────────
    if (!options?.allowAuthenticatedCache) {
      const hasAuth = !!(
        req.headers?.['authorization'] ||
        req.headers?.['cookie']
      );
      if (hasAuth) return next.handle();
    }

    // ── Build cache key (with optional vary-header suffix) ───────────────────
    const baseKey: CacheKey = options?.keyBuilder
      ? options.keyBuilder(context)
      : (buildCacheKey('http', req.url ?? 'unknown') as CacheKey);

    const key = options?.varyHeaders?.length
      ? this.applyVaryKey(baseKey, req.headers ?? {}, options.varyHeaders)
      : baseKey;

    // ── Read-through ─────────────────────────────────────────────────────────
    return from(
      this.cacheService.get<unknown>(key).then((cached) => {
        if (cached !== undefined) return of(cached);

        return next.handle().pipe(
          switchMap((response) => {
            // Never cache null/undefined responses
            if (response === null || response === undefined) return of(response);

            return from(
              this.cacheService
                .set(key, response, {
                  ttlSeconds: options?.ttlSeconds,
                  tags:       options?.tags,
                })
                .then(() => response)
                .catch(() => response), // set() failure must not break the response
            );
          }),
        );
      }),
    ).pipe(
      switchMap((result) => (result instanceof Observable ? result : of(result))),
    );
  }

  // ─── Vary-key builder ──────────────────────────────────────────────────────

  /**
   * applyVaryKey(baseKey, headers, varyHeaders)
   *
   * Appends relevant header values to the cache key so different content
   * variants (e.g. different Accept-Language values) are stored separately.
   *
   * Example:
   *   baseKey      = 'http:/api/products/123'
   *   varyHeaders  = ['Accept-Language']
   *   header value = 'en-US'
   *   result       = 'http:/api/products/123:lang=en-US'
   */
  private applyVaryKey(
    baseKey:     CacheKey,
    headers:     Record<string, string | string[] | undefined>,
    varyHeaders: string[],
  ): CacheKey {
    const suffix = varyHeaders
      .map((h) => {
        const value = headers[h.toLowerCase()];
        const str   = Array.isArray(value) ? value[0] : (value ?? '');
        return `${h.toLowerCase()}=${str.slice(0, 32)}`;
      })
      .join(':');

    return suffix ? (`${baseKey}:${suffix}` as CacheKey) : baseKey;
  }
}

// ─── @HttpCacheOptions ────────────────────────────────────────────────────────

export interface HttpCacheConfig {
  /**
   * Builds the cache key from the execution context.
   * Defaults to buildCacheKey('http', request.url).
   */
  keyBuilder?: (context: ExecutionContext) => CacheKey;

  /** TTL in seconds. Defaults to module defaultTtlSeconds. */
  ttlSeconds?: TtlSeconds;

  /** Tags to associate with this HTTP cache entry (for bulk invalidation). */
  tags?: CacheTag[];

  /**
   * Request headers whose values should be included in the cache key.
   * Use this to serve different cached responses for different content variants.
   *
   * Example:
   *   varyHeaders: ['Accept-Language', 'Accept']
   *
   * This appends the header values to the key:
   *   'http:/api/products:accept-language=en-US:accept=application/json'
   */
  varyHeaders?: string[];

  /**
   * When true, authenticated requests (with Authorization or Cookie headers)
   * are cached. Only use this for genuinely public data that happens to accept
   * auth headers without changing the response based on identity.
   *
   * DEFAULT: false — authenticated requests are never cached.
   *          This is the safe default to prevent data leakage across users.
   *
   * @default false
   */
  allowAuthenticatedCache?: boolean;
}


export function HttpCacheOptions(config: HttpCacheConfig): MethodDecorator & ClassDecorator {
  return SetMetadata(HTTP_CACHE_OPTIONS_KEY, config);
}
