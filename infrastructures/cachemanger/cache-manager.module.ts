/**
 * cache-manager.module.ts
 *
 * FIXES APPLIED:
 *
 * CRITICAL #3 — forRootAsync: Redis connection never injected.
 *   FIX: Uses RedisModule.forRootAsync() that injects CACHE_MANAGER_OPTIONS.
 *
 * DUAL QUEUE — CacheManagerModule uses QueueService (not BullModule directly).
 *   FIX: CacheManagerModule now accepts a QueueService injection via
 *   CACHE_WRITE_QUEUE_SERVICE token.
 *
 * FIX C5 — asyncOptions.imports was registered THREE times:
 *   1. In CacheModule.forRootAsync({ imports: asyncOptions.imports, ... })
 *   2. In RedisModule.forRootAsync({ imports: asyncOptions.imports, ... })
 *   3. Directly in the module's own imports array: ...(asyncOptions.imports ?? [])
 *
 *   This caused ConfigModule (or any injected module) to be instantiated
 *   three times, potentially causing DI conflicts for global modules.
 *
 *   FIX: asyncOptions.imports is passed ONLY to the module's top-level
 *   imports array. CacheModule.forRootAsync and RedisModule.forRootAsync
 *   receive CACHE_MANAGER_OPTIONS as their inject token — which is already
 *   resolved from the factory — so they don't need asyncOptions.imports.
 */

import { Module, Global, DynamicModule, Provider, InjectionToken } from '@nestjs/common';

import { CacheModule }                      from '../cache/cache.module';
import { RedisModule }                      from '../redis/redis.module';

import { CacheManagerService }              from './cache-manager.service';
import { CacheWriteWorker }                 from './workers/cache-write.worker';
import { CacheManagerHealthIndicator }      from './cache-manager.health';

import { CacheManagerOptions }              from './cache-manager.types';
import { CACHE_MANAGER_OPTIONS }            from './cache-manager.tokens';

/** Token for the QueueService used to enqueue cache-write jobs. */
export const CACHE_WRITE_QUEUE_SERVICE = 'CACHE_WRITE_QUEUE_SERVICE';

export interface CacheManagerAsyncOptions {
  imports?:        DynamicModule['imports'];
  inject?:         InjectionToken[];
  useFactory:      (...args: any[]) => Promise<CacheManagerOptions> | CacheManagerOptions;
  extraProviders?: Provider[];
}

@Global()
@Module({})
export class CacheManagerModule {
  /**
   * forRoot — eager sync configuration.
   */
  static forRoot(options: CacheManagerOptions = {}): DynamicModule {
    return {
      module: CacheManagerModule,
      imports: [
        CacheModule.forRoot({
          defaultTtlSeconds: options.l1TtlSeconds   ?? 30,
          maxKeys:           options.l1MaxKeys       ?? 1000,
          sweepIntervalMs:   options.sweepIntervalMs ?? 60_000,
          safeMode:          true,
          multiLayer: {
            writeStrategy:     'write-through',
            backfillL1OnL2Hit: true,
            circuitBreaker: {
              failureThreshold: 5,
              successThreshold: 2,
              openDurationMs:   30_000,
            },
          },
        }),

        RedisModule.forRoot({
          connection:               options.redis?.connection ?? {},
          keyPrefix:                options.keyPrefix ?? '',
          enableCacheIntegration:   true,
          cacheInvalidationChannel: options.invalidationChannel ?? '__cache_invalidation__',
          safeMode:                 true,
        }),
      ],
      providers: [
        { provide: CACHE_MANAGER_OPTIONS, useValue: options },
        CacheManagerService,
        CacheWriteWorker,
        CacheManagerHealthIndicator,
        ...(options.extraProviders ?? []),
      ],
      exports: [CacheManagerService, CacheManagerHealthIndicator],
    };
  }

  /**
   * forRootAsync — lazy async configuration.
   *
   * FIX C5: asyncOptions.imports is now passed ONLY to the top-level module
   * imports, NOT duplicated into the child forRootAsync calls.
   *
   * The child modules (CacheModule, RedisModule) inject CACHE_MANAGER_OPTIONS
   * directly — that token is provided in the providers array and resolved from
   * the factory. They do NOT need asyncOptions.imports because the factory
   * result is available as a provider, not as a module import.
   *
   * FIX CRITICAL #3: Redis is wired via forRootAsync with CACHE_MANAGER_OPTIONS.
   */
  static forRootAsync(asyncOptions: CacheManagerAsyncOptions): DynamicModule {
    const optionsProvider: Provider = {
      provide:    CACHE_MANAGER_OPTIONS,
      inject:     asyncOptions.inject ?? [],
      useFactory: asyncOptions.useFactory,
    };

    return {
      module: CacheManagerModule,

      /**
       * FIX C5: asyncOptions.imports appears ONCE — here at the module level.
       * The child CacheModule/RedisModule async configurations inject
       * CACHE_MANAGER_OPTIONS which is already resolved by the optionsProvider.
       * They do NOT need asyncOptions.imports because ConfigService (or whatever
       * is in asyncOptions.inject) is already resolved at the parent level.
       */
      imports: [
        // Dynamic CacheModule — uses already-resolved CACHE_MANAGER_OPTIONS
        CacheModule.forRootAsync({
          // FIX C5: No asyncOptions.imports here — CACHE_MANAGER_OPTIONS is
          // provided as a token at THIS module level, not via imports.
          inject:     [CACHE_MANAGER_OPTIONS],
          useFactory: (opts: CacheManagerOptions) => ({
            defaultTtlSeconds: opts.l1TtlSeconds   ?? 30,
            maxKeys:           opts.l1MaxKeys       ?? 1000,
            sweepIntervalMs:   opts.sweepIntervalMs ?? 60_000,
            safeMode:          true,
            multiLayer: {
              writeStrategy:     'write-through',
              backfillL1OnL2Hit: true,
              circuitBreaker: {
                failureThreshold: 5,
                successThreshold: 2,
                openDurationMs:   30_000,
              },
            },
          }),
        }),

        /**
         * FIX CRITICAL #3: Use RedisModule.forRootAsync so the actual
         * Redis connection config from CacheManagerOptions is applied.
         * FIX C5: No asyncOptions.imports here — same reason as above.
         */
        RedisModule.forRootAsync({
          inject:     [CACHE_MANAGER_OPTIONS],
          useFactory: (opts: CacheManagerOptions) => ({
            connection:               opts.redis?.connection ?? {},
            keyPrefix:                opts.keyPrefix ?? '',
            enableCacheIntegration:   true,
            cacheInvalidationChannel: opts.invalidationChannel ?? '__cache_invalidation__',
            safeMode:                 true,
          }),
        }),

        // FIX C5: asyncOptions.imports appears exactly ONCE — at the module level
        ...(asyncOptions.imports ?? []),
      ],
      providers: [
        optionsProvider,
        ...(asyncOptions.extraProviders ?? []),
        CacheManagerService,
        CacheWriteWorker,
        CacheManagerHealthIndicator,
      ],
      exports: [CacheManagerService, CacheManagerHealthIndicator],
    };
  }
}
