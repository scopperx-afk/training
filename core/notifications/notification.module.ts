/**
 * notification.module.ts
 *
 * @Global() NestJS module — import once in AppModule.
 *
 * ─── Minimal setup ─────────────────────────────────────────────────────────
 *
 *   NotificationModule.forRootAsync({
 *     imports:    [AuthModule, CacheManagerModule, RedisModule],
 *     inject:     [PrismaService, RealtimeService],
 *     useFactory: (prisma, realtime) => ({
 *       notificationRepository:   new NotificationRepository(prisma),
 *       outboxRepository:         new NotificationOutboxRepository(prisma),
 *       preferencesRepository:    new MongoNotificationPreferencesRepository(mongo),
 *       realtimeChannel:          realtime,
 *       pushProvider:             new NoopPushProvider(),
 *     }),
 *   })
 *
 * ─── Full production setup ─────────────────────────────────────────────────
 *
 *   NotificationModule.forRootAsync({
 *     imports:    [AuthModule, CacheManagerModule.forRoot(...), QueueModule.forRoot(...),
 *                  EventsModule.forRoot(...), RedisModule.forRoot(...), LoggerModule.forRoot(...)],
 *     inject:     [PrismaService, RealtimeService],
 *     useFactory: (prisma, realtime) => ({
 *       notificationRepository:   new NotificationRepository(prisma),
 *       outboxRepository:         new NotificationOutboxRepository(prisma),
 *       preferencesRepository:    new MongoNotificationPreferencesRepository(mongo),
 *       realtimeChannel:          realtime,
 *       pushProvider:             new FcmProvider(...),  // or pass both FCM + APNs
 *       fcm:   { serviceAccount: process.env.FIREBASE_SA },
 *       apns:  { key: process.env.APNS_KEY, keyId: '...', teamId: '...', bundleId: '...' },
 *       deviceTokenStore:         new PrismaDeviceTokenStore(prisma),
 *     }),
 *   })
 *
 * ─── Using in a feature module ──────────────────────────────────────────────
 *
 *   // No imports needed — @Global()
 *   constructor(private readonly notifications: NotificationService) {}
 *
 *   await this.notifications.create({ userId, type: 'post.like', title: '...', body: '...' });
 */

import { Module, Global, DynamicModule, Provider, InjectionToken } from '@nestjs/common';

// ── Services ──────────────────────────────────────────────────────────────────
import { NotificationService }            from './application/services/notification.service';
import { NotificationDispatcherService }  from './application/services/notification-dispatcher.service';
import { NotificationPreferencesService } from './application/services/notification-preferences.service';
import { NotificationAggregationService } from './application/services/notification-aggregation.service';
import { NotificationMetricsService }     from './application/services/notification-metrics.service';
import { StrategiesRegistry }             from './application/strategies/strategies.registry';

// ── Infrastructure ────────────────────────────────────────────────────────────
import { NotificationCacheService }        from './infrastructure/cache/notification.cache';
import { NotificationIdempotencyService }  from './infrastructure/idempotency/notification-idempotency.service';
import { NotificationRateLimiterService }  from './infrastructure/rate-limiter/notification-rate-limiter.service';
import { NotificationOutboxRepository }    from './infrastructure/outbox/notification-outbox.repository';
import { NotificationOutboxProcessor }     from './infrastructure/outbox/notification-outbox.processor';
import { NotificationProducer }            from './infrastructure/queue/notification.producer';
import { NotificationProcessor }           from './infrastructure/queue/notification.processor';
import { NotificationListener }            from './infrastructure/listeners/notification.listener';
import { InAppChannel }                    from './infrastructure/channels/in-app/in-app.channel';
import { PushChannel }                     from './infrastructure/channels/push/push.channel';
import { EmailChannel }                    from './infrastructure/channels/email/email.channel';
import { FcmProvider }                     from './infrastructure/channels/push/providers/fcm.provider';
import { ApnsProvider }                    from './infrastructure/channels/push/providers/apns.provider';
import { NoopPushProvider }                from './infrastructure/channels/push/providers/noop-push.provider';

// ── Presentation ──────────────────────────────────────────────────────────────
import { NotificationController }          from './presentation/controllers/notification.controller';

// ── Interfaces & tokens ───────────────────────────────────────────────────────
import { INotificationRepository }         from './domain/interfaces/notification.repository.interface';
import { IRealtimeChannel }                from './domain/interfaces/notification-channel.interface';
import { INotificationPreferencesRepository }
  from './domain/interfaces/notification-preferences.repository.interface';
import { IPushProvider }                   from './infrastructure/channels/push/providers/push-provider.interface';
import { IDeviceTokenStore, DEVICE_TOKEN_STORE }
  from './infrastructure/channels/push/push.channel';
import {
  NOTIFICATION_MODULE_OPTIONS,
  NOTIFICATION_REPOSITORY,
  NOTIFICATION_OUTBOX_REPO,
  NOTIFICATION_PUSH_PROVIDER,
  NOTIFICATION_REALTIME,
  NOTIFICATION_PREF_REPOSITORY,
} from './shared/constants/notification.constants';

// ─── Module options ───────────────────────────────────────────────────────────

export interface NotificationModuleOptions {
  notificationRepository:  INotificationRepository;
  outboxRepository:        ReturnType<typeof NotificationOutboxRepository.prototype.constructor extends new(...a: never[]) => infer I ? () => I : never> extends never ? object : object;
  preferencesRepository:   INotificationPreferencesRepository;
  realtimeChannel?:        IRealtimeChannel;
  pushProvider?:           IPushProvider;
  deviceTokenStore?:       IDeviceTokenStore;

  /** FCM config — passed to FcmProvider.onModuleInit(). */
  fcm?: { serviceAccount?: string | object };
  /** APNs config — passed to ApnsProvider.onModuleInit(). */
  apns?: { key?: string; keyId?: string; teamId?: string; bundleId?: string };
}

export interface NotificationModuleAsyncOptions {
  imports?:       DynamicModule['imports'];
  inject?:        InjectionToken[];
  useFactory:     (...args: unknown[]) => Promise<NotificationModuleOptions> | NotificationModuleOptions;
  extraProviders?: Provider[];
}

// ─── Core providers ───────────────────────────────────────────────────────────

function buildCoreProviders(): Provider[] {
  return [
    // ── Application services
    NotificationService,
    NotificationDispatcherService,
    NotificationPreferencesService,
    NotificationAggregationService,
    NotificationMetricsService,
    StrategiesRegistry,

    // ── Infrastructure
    NotificationCacheService,
    NotificationIdempotencyService,
    NotificationRateLimiterService,
    NotificationOutboxRepository,
    NotificationOutboxProcessor,
    NotificationProducer,
    NotificationProcessor,
    NotificationListener,

    // ── Channels
    InAppChannel,
    PushChannel,
    EmailChannel,
    FcmProvider,
    ApnsProvider,
    NoopPushProvider,
  ];
}

function buildOptionsProviders(options: NotificationModuleOptions): Provider[] {
  return [
    { provide: NOTIFICATION_MODULE_OPTIONS,  useValue: options },
    { provide: NOTIFICATION_REPOSITORY,      useValue: options.notificationRepository },
    { provide: NOTIFICATION_PREF_REPOSITORY, useValue: options.preferencesRepository },

    // Push provider — caller decides FCM / APNs / Noop
    {
      provide:  NOTIFICATION_PUSH_PROVIDER,
      useValue: options.pushProvider ?? new NoopPushProvider(),
    },

    // Realtime channel (optional — graceful fallback if not provided)
    ...(options.realtimeChannel
      ? [{ provide: NOTIFICATION_REALTIME, useValue: options.realtimeChannel }]
      : []),

    // Device token store (optional)
    ...(options.deviceTokenStore
      ? [{ provide: DEVICE_TOKEN_STORE, useValue: options.deviceTokenStore }]
      : []),
  ];
}

// ─── Exports ──────────────────────────────────────────────────────────────────

const EXPORTED_PROVIDERS = [
  NotificationService,
  NotificationPreferencesService,
  NotificationMetricsService,
  StrategiesRegistry,
];

// ─── Module ───────────────────────────────────────────────────────────────────

@Global()
@Module({})
export class NotificationModule {

  static forRoot(options: NotificationModuleOptions): DynamicModule {
    const providers = [
      ...buildOptionsProviders(options),
      ...buildCoreProviders(),
    ];

    return {
      module:      NotificationModule,
      controllers: [NotificationController],
      providers,
      exports:     EXPORTED_PROVIDERS,
    };
  }

  static forRootAsync(asyncOptions: NotificationModuleAsyncOptions): DynamicModule {
    const optionsProvider: Provider = {
      provide:    NOTIFICATION_MODULE_OPTIONS,
      useFactory: asyncOptions.useFactory,
      inject:     (asyncOptions.inject ?? []) as never[],
    };

    const dynamicProviders: Provider[] = [
      optionsProvider,
      // Derive concrete providers from the resolved options at runtime
      {
        provide:    NOTIFICATION_REPOSITORY,
        useFactory: (opts: NotificationModuleOptions) => opts.notificationRepository,
        inject:     [NOTIFICATION_MODULE_OPTIONS],
      },
      {
        provide:    NOTIFICATION_PREF_REPOSITORY,
        useFactory: (opts: NotificationModuleOptions) => opts.preferencesRepository,
        inject:     [NOTIFICATION_MODULE_OPTIONS],
      },
      {
        provide:    NOTIFICATION_PUSH_PROVIDER,
        useFactory: (opts: NotificationModuleOptions): IPushProvider =>
          opts.pushProvider ?? new NoopPushProvider(),
        inject:     [NOTIFICATION_MODULE_OPTIONS],
      },
      {
        provide:    NOTIFICATION_REALTIME,
        useFactory: (opts: NotificationModuleOptions) => opts.realtimeChannel ?? null,
        inject:     [NOTIFICATION_MODULE_OPTIONS],
      },
      {
        provide:    DEVICE_TOKEN_STORE,
        useFactory: (opts: NotificationModuleOptions) => opts.deviceTokenStore ?? null,
        inject:     [NOTIFICATION_MODULE_OPTIONS],
      },
    ];

    return {
      module:      NotificationModule,
      imports:     asyncOptions.imports ?? [],
      controllers: [NotificationController],
      providers: [
        ...dynamicProviders,
        ...(asyncOptions.extraProviders ?? []),
        ...buildCoreProviders(),
      ],
      exports: EXPORTED_PROVIDERS,
    };
  }
}
