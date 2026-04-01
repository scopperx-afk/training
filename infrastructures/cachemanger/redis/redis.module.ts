
import {
  Module,
  Global,
  DynamicModule,
  Provider,
  InjectionToken,
} from '@nestjs/common';
import { RedisService }                      from './redis.service';
import { RedisPubSubService }                from './redis.pubsub';
import { RedisHealthIndicator }              from './redis.health';
import { RedisSerializerService, RedisJsonSerializer } from './redis.serializer';
import { RedisAdapter }                      from './adapters/redis.adapter';
import { IoRedisAdapter }                    from './adapters/ioredis.adapter';
import { RedisCacheAdapter }                 from './integrations/redis-cache.adapter';
import { RedisPubSubInvalidationAdapter }    from './integrations/redis-pubsub-invalidation.adapter';
import {
  REDIS_MODULE_OPTIONS,
  REDIS_CLIENT_TOKEN,
  BULLMQ_REDIS_CLIENT,
  EVENTS_REDIS_CLIENT,
} from './redis.tokens';
import {
  CACHE_L2_ADAPTER,
  CACHE_DISTRIBUTED_INVALIDATION_TOKEN,
} from '../cache/cache.tokens';
import { RedisModuleOptions } from './redis.types';

export interface RedisModuleAsyncOptions {
  imports?:        DynamicModule['imports'];
  inject?:         InjectionToken[];
  useFactory:      (...args: any[]) => Promise<RedisModuleOptions> | RedisModuleOptions;
  extraProviders?: Provider[];
}

// ─── Provider builders ────────────────────────────────────────────────────────

function coreProviders(): Provider[] {
  return [
    RedisJsonSerializer,
    RedisSerializerService,
    { provide: RedisAdapter, useClass: IoRedisAdapter },
    RedisService,
    RedisPubSubService,
    RedisHealthIndicator,
  ];
}

function rawClientProviders(): Provider[] {
  const factory = (svc: RedisService) => svc.getClient();

  return [
    { provide: REDIS_CLIENT_TOKEN,   inject: [RedisService], useFactory: factory },
    { provide: EVENTS_REDIS_CLIENT,  inject: [RedisService], useFactory: factory },
    { provide: BULLMQ_REDIS_CLIENT,  inject: [RedisService], useFactory: factory },
  ];
}

function cacheIntegrationProviders(): Provider[] {
  return [
    { provide: CACHE_L2_ADAPTER,                     useClass: RedisCacheAdapter },
    { provide: CACHE_DISTRIBUTED_INVALIDATION_TOKEN, useClass: RedisPubSubInvalidationAdapter },
  ];
}

// ─── Exports ──────────────────────────────────────────────────────────────────

const BASE_EXPORTS: InjectionToken[] = [
  RedisService,
  RedisPubSubService,
  RedisAdapter,
  RedisHealthIndicator,
  REDIS_CLIENT_TOKEN,
  EVENTS_REDIS_CLIENT,
  BULLMQ_REDIS_CLIENT,
];

const CACHE_EXPORTS: InjectionToken[] = [
  CACHE_L2_ADAPTER,
  CACHE_DISTRIBUTED_INVALIDATION_TOKEN,
];

// ─── Module ───────────────────────────────────────────────────────────────────

@Global()
@Module({})
export class RedisModule {
  static forRoot(options: RedisModuleOptions): DynamicModule {
    const enableCache = options.enableCacheIntegration !== false;

    const providers: Provider[] = [
      { provide: REDIS_MODULE_OPTIONS, useValue: options },
      ...coreProviders(),
      ...rawClientProviders(),
      ...(enableCache ? cacheIntegrationProviders() : []),
    ];

    return {
      module:    RedisModule,
      providers,
      exports: enableCache ? [...BASE_EXPORTS, ...CACHE_EXPORTS] : BASE_EXPORTS,
    };
  }

  static forRootAsync(asyncOptions: RedisModuleAsyncOptions): DynamicModule {
    const optionsProvider: Provider = {
      provide:    REDIS_MODULE_OPTIONS,
      inject:     asyncOptions.inject ?? [],
      useFactory: asyncOptions.useFactory,
    };

    const conditionalCacheAdapterProvider: Provider = {
      provide:  CACHE_L2_ADAPTER,
      inject:   [REDIS_MODULE_OPTIONS, RedisAdapter],
      useFactory: (opts: RedisModuleOptions, adapter: RedisAdapter) => {
        if (opts.enableCacheIntegration === false) return null;
        return new RedisCacheAdapter(adapter, opts);
      },
    };

    const conditionalInvalidationProvider: Provider = {
      provide:  CACHE_DISTRIBUTED_INVALIDATION_TOKEN,
      inject:   [REDIS_MODULE_OPTIONS, RedisAdapter],
      useFactory: (opts: RedisModuleOptions, adapter: RedisAdapter) => {
        if (opts.enableCacheIntegration === false) return null;
        return new RedisPubSubInvalidationAdapter(adapter, opts);
      },
    };

    const providers: Provider[] = [
      optionsProvider,
      ...(asyncOptions.extraProviders ?? []),
      ...coreProviders(),
      ...rawClientProviders(),
      conditionalCacheAdapterProvider,
      conditionalInvalidationProvider,
    ];

    return {
      module:    RedisModule,
      imports:   asyncOptions.imports ?? [],
      providers,
      exports:   [...BASE_EXPORTS, ...CACHE_EXPORTS],
    };
  }
}
