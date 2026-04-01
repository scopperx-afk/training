import {
  Module,
  Global,
  DynamicModule,
  Provider,
  InjectionToken,
  MiddlewareConsumer,
  NestModule,
  RequestMethod,
  Inject,
  Optional,
} from '@nestjs/common';
import { APP_INTERCEPTOR, APP_FILTER } from '@nestjs/core';
import { LoggerService }           from './logger.service';
import { LoggerContextService }    from './logger.context';
import { LoggerMiddleware }        from './logger.middleware';
import { LoggingInterceptor }      from './logger.interceptor';
import { LoggerExceptionFilter }   from './logger.filter';
import { LoggerModuleOptions }     from './logger.types';
import { LOGGER_MODULE_OPTIONS }   from './logger.constants';

// ─── Async options contract ───────────────────────────────────────────────────

export interface LoggerModuleAsyncOptions {
  imports?:        DynamicModule['imports'];
  inject?:         InjectionToken[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  useFactory:      (...args: any[]) => Promise<LoggerModuleOptions> | LoggerModuleOptions;
  extraProviders?: Provider[];
}

// ─── Shared provider builders ─────────────────────────────────────────────────

function coreProviders(): Provider[] {
  return [
    LoggerContextService,
    LoggerMiddleware,
    LoggerService,
    {
      provide:  APP_INTERCEPTOR,
      useClass: LoggingInterceptor,
    },
    {
      provide:  APP_FILTER,
      useClass: LoggerExceptionFilter,
    },
  ];
}

// ─── Default excluded routes ─────────────────────────────────────────────────

const DEFAULT_EXCLUDED_ROUTES: Array<{ path: string; method: RequestMethod }> = [
  { path: 'health',       method: RequestMethod.GET },
  { path: 'health/ready', method: RequestMethod.GET },
  { path: 'health/live',  method: RequestMethod.GET },
];

// ─── Module ───────────────────────────────────────────────────────────────────

@Global()
@Module({})
export class LoggerModule implements NestModule {
  constructor(
    @Optional()
    @Inject(LOGGER_MODULE_OPTIONS)
    private readonly moduleOptions: LoggerModuleOptions = {},
  ) {}

  // ─── Static Registration ───────────────────────────────────────────────────

  static forRoot(options: LoggerModuleOptions = {}): DynamicModule {
    const optionsProvider: Provider = {
      provide:  LOGGER_MODULE_OPTIONS,
      useValue: options,
    };

    return {
      module:    LoggerModule,
      providers: [optionsProvider, ...coreProviders()],
      exports:   [LoggerService, LoggerContextService],
    };
  }

  // ─── Async Registration ────────────────────────────────────────────────────

  static forRootAsync(asyncOptions: LoggerModuleAsyncOptions): DynamicModule {
    const optionsProvider: Provider = {
      provide:    LOGGER_MODULE_OPTIONS,
      inject:     asyncOptions.inject ?? [],
      useFactory: asyncOptions.useFactory,
    };

    return {
      module:    LoggerModule,
      imports:   asyncOptions.imports ?? [],
      providers: [
        optionsProvider,
        ...(asyncOptions.extraProviders ?? []),
        ...coreProviders(),
      ],
      exports: [LoggerService, LoggerContextService],
    };
  }

  // ─── Middleware ────────────────────────────────────────────────────────────

  /**
   * Seeds AsyncLocalStorage with requestId, IP, method, and startTime
   * before any guard, pipe, or interceptor runs.
   *
   * FIX: configure() now reads excludeMiddlewarePaths from the injected
   * options instead of being a static comment.  The module receives options
   * via @Inject(LOGGER_MODULE_OPTIONS) in its constructor so they are
   * available here at middleware-wiring time.
   *
   * When excludeMiddlewarePaths is undefined, DEFAULT_EXCLUDED_ROUTES applies.
   * When it is an empty array [], ALL routes are logged (including health).
   */
  configure(consumer: MiddlewareConsumer): void {
    const excludePaths =
      this.moduleOptions.excludeMiddlewarePaths ?? DEFAULT_EXCLUDED_ROUTES;

    const applier = consumer.apply(LoggerMiddleware);

    if (excludePaths.length > 0) {
      applier
        .exclude(...excludePaths)
        .forRoutes({ path: '*', method: RequestMethod.ALL });
    } else {
      // Empty exclusion list — log every route
      applier.forRoutes({ path: '*', method: RequestMethod.ALL });
    }
  }
}
