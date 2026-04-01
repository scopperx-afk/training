import {
  Module, Global, DynamicModule, Provider,
  InjectionToken, Type,
} from '@nestjs/common';
import { QueueService, QUEUE_EVENT_CONTEXT_TOKEN } from './queue.service';
import { QueueProcessorExplorer }  from './queue.explorer';
import { QueueContextService }     from './queue.context';
import { QueueAdapter }            from './queue.adapter';
import { InMemoryQueueAdapter }    from './in-memory-queue.adapter';
import { QueueModuleOptions }      from './queue.types';
import { QUEUE_MODULE_OPTIONS }    from './queue.constants';

// ─── Async options ────────────────────────────────────────────────────────────

export interface QueueModuleAsyncOptions {
  imports?:        DynamicModule['imports'];
  inject?:         InjectionToken[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  useFactory:      (...args: any[]) => Promise<QueueModuleOptions> | QueueModuleOptions;
  extraProviders?: Provider[];
  adapter?: Type<QueueAdapter> | Provider;
}

// ─── Adapter provider resolution ─────────────────────────────────────────────

function resolveAdapterProvider(adapter?: Type<QueueAdapter> | Provider): Provider {
  if (!adapter) {
    return { provide: QueueAdapter, useClass: InMemoryQueueAdapter };
  }
  if (typeof adapter === 'function') {
    return { provide: QueueAdapter, useClass: adapter };
  }
  // It's a full Provider — validate token
  const provider = adapter as Provider;
  if ('provide' in provider && provider.provide !== QueueAdapter) {
    throw new Error(
      `[QueueModule] Custom adapter provider must use QueueAdapter as the provide token. ` +
      `Received: ${String(provider.provide)}`,
    );
  }
  return provider;
}

// ─── Infrastructure providers ─────────────────────────────────────────────────
function infraProviders(): Provider[] {
  return [
    QueueContextService,
    QueueService,
    QueueProcessorExplorer,
  ];
}

// ─── Module ───────────────────────────────────────────────────────────────────
@Global()
@Module({})
export class QueueModule {
  static forRoot(
    options: QueueModuleOptions = {},
    adapter?: Type<QueueAdapter>,
  ): DynamicModule {
    const optionsProvider: Provider = {
      provide:  QUEUE_MODULE_OPTIONS,
      useValue: options,
    };

    const adapterProvider = resolveAdapterProvider(adapter);

    return {
      module:    QueueModule,
      providers: [optionsProvider, adapterProvider, ...infraProviders()],
      exports:   [QueueService, QueueContextService, QueueAdapter],
    };
  }

  static forRootAsync(asyncOptions: QueueModuleAsyncOptions): DynamicModule {
    const optionsProvider: Provider = {
      provide:    QUEUE_MODULE_OPTIONS,
      inject:     asyncOptions.inject ?? [],
      useFactory: asyncOptions.useFactory,
    };

    const adapterProvider = resolveAdapterProvider(asyncOptions.adapter);

    return {
      module:    QueueModule,
      imports:   asyncOptions.imports ?? [],
      providers: [
        optionsProvider,
        adapterProvider,
        ...(asyncOptions.extraProviders ?? []),
        ...infraProviders(),
      ],
      exports: [QueueService, QueueContextService, QueueAdapter],
    };
  }
}
