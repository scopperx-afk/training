
import {
  Module, Global, DynamicModule, Provider, InjectionToken,
} from '@nestjs/common';
import { StorageService }                 from './storage.service';
import { StorageAdapter }                 from './adapters/storage.adapter';
import { R2StorageAdapter }               from './adapters/r2-storage.adapter';
import { StorageMetricsService }          from './storage.metrics';
import { StorageHealthIndicator }         from './storage.health';
import { StorageMultipartService }        from './multipart/storage-multipart.service';
import { StorageDedupService }            from './deduplication/storage-dedup.service';
import { StorageImageProcessorService }   from './image-processing/storage-image-processor.service';
import { StorageQueueService }            from './queue/storage-queue.service';
import { NoOpCdnAdapter }                 from './cdn/cloudflare-cdn.adapter';
import { NoOpVirusScanAdapter }           from './virus-scan/storage-virus-scan.interface';
import {
  STORAGE_MODULE_OPTIONS,
  STORAGE_CDN_TOKEN,
  STORAGE_VIRUS_SCAN_TOKEN,
} from './storage.tokens';
import { StorageModuleOptions }           from './storage.types';
import { validateStorageConfig }          from './storage.config';

export interface StorageModuleAsyncOptions {
  imports?:        DynamicModule['imports'];
  inject?:         InjectionToken[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  useFactory:      (...args: any[]) => Promise<StorageModuleOptions> | StorageModuleOptions;
  extraProviders?: Provider[];
}

// ─── Core providers ───────────────────────────────────────────────────────────

function coreProviders(): Provider[] {
  return [
    { provide: StorageAdapter, useClass: R2StorageAdapter },
    StorageMetricsService,
    StorageService,
    StorageHealthIndicator,
    StorageMultipartService,
    StorageDedupService,
    StorageImageProcessorService,
    StorageQueueService,
    { provide: STORAGE_CDN_TOKEN, useClass: NoOpCdnAdapter },
    { provide: STORAGE_VIRUS_SCAN_TOKEN, useClass: NoOpVirusScanAdapter },
  ];
}

// ─── Module ───────────────────────────────────────────────────────────────────

@Global()
@Module({})
export class StorageModule {
  static forRoot(options: StorageModuleOptions): DynamicModule {
    validateStorageConfig(options);

    return {
      module:    StorageModule,
      providers: [
        { provide: STORAGE_MODULE_OPTIONS, useValue: options },
        ...coreProviders(),
      ],
      exports: [
        StorageService,
        StorageAdapter,
        StorageMetricsService,
        StorageHealthIndicator,
        StorageMultipartService,
        StorageDedupService,
        StorageImageProcessorService,
        StorageQueueService,
      ],
    };
  }

  static forRootAsync(asyncOptions: StorageModuleAsyncOptions): DynamicModule {
    const optionsProvider: Provider = {
      provide:    STORAGE_MODULE_OPTIONS,
      inject:     asyncOptions.inject ?? [],
      useFactory: async (...args: unknown[]) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const opts = await asyncOptions.useFactory(...args as any[]);
        validateStorageConfig(opts);
        return opts;
      },
    };

    return {
      module:    StorageModule,
      imports:   asyncOptions.imports ?? [],
      providers: [
        optionsProvider,
        ...(asyncOptions.extraProviders ?? []),
        ...coreProviders(),
      ],
      exports: [
        StorageService,
        StorageAdapter,
        StorageMetricsService,
        StorageHealthIndicator,
        StorageMultipartService,
        StorageDedupService,
        StorageImageProcessorService,
        StorageQueueService,
      ],
    };
  }
}
