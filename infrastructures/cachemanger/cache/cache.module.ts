

import {
  Module,
  Global,
  DynamicModule,
  Provider,
  InjectionToken,
} from '@nestjs/common';
import { CacheService } from './cache.service';
import { CacheAdapter } from './cache.adapter';
import { InMemoryCacheAdapter } from './in-memory-cache.adapter';
import { MultiLayerCacheAdapter } from './multi-layer-cache.adapter';
import { CacheMetricsService } from './cache.metrics';
import { CacheSerializerService } from './cache.serializer';
import { CacheDistributedInvalidationService } from './cache-distributed-invalidation.service';
import { CacheStampedeGuard } from './cache.stampede';
import { CacheModuleOptions } from './cache.types';
import {
  CACHE_MODULE_OPTIONS,
  CACHE_L1_ADAPTER,
  CACHE_L2_ADAPTER,
} from './cache.constants';

export interface CacheModuleAsyncOptions {
  imports?: DynamicModule['imports'];
  inject?: InjectionToken[];
  useFactory: (...args: any[]) => Promise<CacheModuleOptions> | CacheModuleOptions;
  extraProviders?: Provider[];
}

function infrastructureProviders(): Provider[] {
  return [
    CacheMetricsService,
    CacheSerializerService,
    CacheDistributedInvalidationService,
    CacheStampedeGuard,
    CacheService,
  ];
}

function singleLayerProviders(): Provider[] {
  return [{ provide: CacheAdapter, useClass: InMemoryCacheAdapter }];
}

function multiLayerProviders(): Provider[] {
  return [
    { provide: CACHE_L1_ADAPTER, useClass: InMemoryCacheAdapter },
    { provide: CacheAdapter, useClass: MultiLayerCacheAdapter },
  ];
}

function buildExports(providers: Provider[]): (string | symbol | Function)[] {
  const baseExports: (string | symbol | Function)[] = [
    CacheService, CacheAdapter, CacheMetricsService, CacheSerializerService,
  ];
  const providedTokens = new Set(
    providers.filter((p) => p && typeof p === 'object' && 'provide' in p).map((p) => (p as { provide: any }).provide),
  );
  if (providedTokens.has(CACHE_L1_ADAPTER)) baseExports.push(CACHE_L1_ADAPTER);
  if (providedTokens.has(CACHE_L2_ADAPTER)) baseExports.push(CACHE_L2_ADAPTER);
  return baseExports;
}

@Global()
@Module({})
export class CacheModule {
  static forRoot(options: CacheModuleOptions = {}): DynamicModule {
    const optionsProvider: Provider = { provide: CACHE_MODULE_OPTIONS, useValue: options };
    const adapterProviders = options.multiLayer ? multiLayerProviders() : singleLayerProviders();
    const providers: Provider[] = [optionsProvider, ...adapterProviders, ...infrastructureProviders()];
    return { module: CacheModule, providers, exports: buildExports(providers) };
  }


  static forRootAsync(asyncOptions: CacheModuleAsyncOptions): DynamicModule {
    const optionsProvider: Provider = {
      provide:    CACHE_MODULE_OPTIONS,
      inject:     asyncOptions.inject ?? [],
      useFactory: asyncOptions.useFactory,
    };

    // L1 adapter: always InMemoryCacheAdapter
    const l1Provider: Provider = {
      provide:  CACHE_L1_ADAPTER,
      useClass: InMemoryCacheAdapter,
    };

    const multiLayerAdapterProvider: Provider = {
      provide:  MultiLayerCacheAdapter,
      useClass: MultiLayerCacheAdapter,
    };

    const conditionalCacheAdapter: Provider = {
      provide:  CacheAdapter,
      inject:   [CACHE_MODULE_OPTIONS, CACHE_L1_ADAPTER, MultiLayerCacheAdapter],
      useFactory: (
        options: CacheModuleOptions,
        l1: InMemoryCacheAdapter,
        multiLayer: MultiLayerCacheAdapter,
      ) => {
        return options.multiLayer ? multiLayer : l1;
      },
    };

    const providers: Provider[] = [
      optionsProvider,
      ...(asyncOptions.extraProviders ?? []),
      l1Provider,
      multiLayerAdapterProvider,
      conditionalCacheAdapter,   // single source of truth for CacheAdapter
      ...infrastructureProviders(),
    ];

    const exports: (string | symbol | Function)[] = [
      CacheService,
      CacheAdapter,
      CacheMetricsService,
      CacheSerializerService,
      CACHE_L1_ADAPTER,
    ];

    return {
      module:  CacheModule,
      imports: asyncOptions.imports ?? [],
      providers,
      exports,
    };
  }
}
