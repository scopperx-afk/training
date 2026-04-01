import {
  Module,
  Global,
  DynamicModule,
  Provider,
  InjectionToken,
  Type,
} from '@nestjs/common';
import { EventsService }             from './events.service';
import { EventsExplorer }            from './events.explorer';
import { EventContextService }       from './events.context';
import { EventBusAdapter }           from './event-bus.adapter';
import { InMemoryEventBusAdapter }   from './in-memory-event-bus.adapter';
import { EventBusHealthIndicator }   from './events.health';
import { EventsMetrics }             from './events.metrics';
import { EventBusOptions }           from './events.types';
import { EVENTS_MODULE_OPTIONS }     from './events.constants';
import { validateMiddlewareOrder }   from './events.middleware-order';

export interface EventsModuleAsyncOptions {
  imports?:        DynamicModule['imports'];
  inject?:         InjectionToken[];
  useFactory:      (...args: any[]) => Promise<EventBusOptions> | EventBusOptions;
  extraProviders?: Provider[];
  adapter?:        Type<EventBusAdapter> | Provider;
}

// ─── Adapter provider builder ─────────────────────────────────────────────────

function resolveAdapterProvider(adapter?: Type<EventBusAdapter> | Provider): Provider {
  if (!adapter) {
    return { provide: EventBusAdapter, useClass: InMemoryEventBusAdapter };
  }
  if (typeof adapter === 'function') {
    return { provide: EventBusAdapter, useClass: adapter };
  }
  const provider = adapter as Provider;
  if ('provide' in provider && provider.provide !== EventBusAdapter) {
    throw new Error(
      `[EventsModule] Custom adapter provider must use EventBusAdapter as the provide token. ` +
      `Received: ${String(provider.provide)}`,
    );
  }
  return provider;
}

// ─── Options provider with middleware validation ───────────────────────────────
function buildStaticOptionsProvider(options: EventBusOptions): Provider {
  // Validate at forRoot() call time — throws before any DI container is built
  if (options.middleware) {
    validateMiddlewareOrder(options.middleware);
  }
  return { provide: EVENTS_MODULE_OPTIONS, useValue: options };
}

// ─── Infrastructure providers ─────────────────────────────────────────────────

function infraProviders(): Provider[] {
  return [
    EventContextService,
    EventsService,
    EventsExplorer,
    EventsMetrics,
    EventBusHealthIndicator,
  ];
}

// ─── Base exports ─────────────────────────────────────────────────────────────

const BASE_EXPORTS: InjectionToken[] = [
  EventsService,
  EventContextService,
  EventBusAdapter,
  EventBusHealthIndicator,
  EventsMetrics,
  EventsExplorer,
];

// ─── Module ───────────────────────────────────────────────────────────────────

@Global()
@Module({})
export class EventsModule {
  static forRoot(
    options: EventBusOptions = {},
    adapter?: Type<EventBusAdapter>,
  ): DynamicModule {
    return {
      module:    EventsModule,
      providers: [
        buildStaticOptionsProvider(options),
        resolveAdapterProvider(adapter),
        ...infraProviders(),
      ],
      exports: BASE_EXPORTS,
    };
  }

  static forRootAsync(asyncOptions: EventsModuleAsyncOptions): DynamicModule {
    const optionsProvider: Provider = {
      provide:    EVENTS_MODULE_OPTIONS,
      inject:     asyncOptions.inject ?? [],
      useFactory: async (...args: unknown[]) => {
        const options = await asyncOptions.useFactory(...args);
        // FIX: validate middleware order inside factory (earliest possible point
        // for async options — still before any service is instantiated)
        if (options.middleware) {
          validateMiddlewareOrder(options.middleware);
        }
        return options;
      },
    };

    return {
      module:    EventsModule,
      imports:   asyncOptions.imports ?? [],
      providers: [
        optionsProvider,
        resolveAdapterProvider(asyncOptions.adapter),
        ...(asyncOptions.extraProviders ?? []),
        ...infraProviders(),
      ],
      exports: BASE_EXPORTS,
    };
  }
}
