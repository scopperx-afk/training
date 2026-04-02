/**
 * notification.module.ts
 *
 * @Global() NestJS module — import once in AppModule, available everywhere.
 *
 * ─── Minimal setup (development) ────────────────────────────────────────────
 *
 *   NotificationModule.forRoot()
 *
 * ─── Full production setup ───────────────────────────────────────────────────
 *
 *   NotificationModule.forRootAsync({
 *     imports: [
 *       MongooseModule,
 *       RedisModule.forRoot(...),
 *       QueueModule.forRoot(...),
 *       EventsModule.forRoot(...),
 *       LoggerModule.forRoot(...),
 *     ],
 *     inject:     [RealtimeService, MyDeviceTokenStore],
 *     useFactory: (realtime: RealtimeService, tokenStore: MyDeviceTokenStore) => ({
 *       realtimeChannel:  realtime,
 *       deviceTokenStore: tokenStore,
 *       fcm: { serviceAccount: process.env.FIREBASE_SA_JSON },
 *       apns: {
 *         key:      process.env.APNS_KEY,
 *         keyId:    process.env.APNS_KEY_ID,
 *         teamId:   process.env.APNS_TEAM_ID,
 *         bundleId: process.env.APNS_BUNDLE_ID,
 *       },
 *     }),
 *   })
 *
 * ─── Using in a feature module ────────────────────────────────────────────────
 *
 *   // Module is @Global() — no imports needed in feature modules
 *   constructor(private readonly notifications: NotificationService) {}
 *
 *   await this.notifications.create({ userId, type: 'post.like', title, body });
 *
 * ─── Registering a strategy ───────────────────────────────────────────────────
 *
 *   @Injectable()
 *   class LikeStrategy implements INotificationStrategy {
 *     readonly type = 'post.like';
 *     // ...implement interface
 *   }
 *
 *   @Module({ providers: [LikeStrategy] })
 *   class PostsModule implements OnModuleInit {
 *     constructor(
 *       private readonly registry: StrategiesRegistry,
 *       private readonly like: LikeStrategy,
 *     ) {}
 *     onModuleInit() { this.registry.register(this.like); }
 *   }
 */

import { Module, Global, DynamicModule, Provider, InjectionToken } from '@nestjs/common';
import { MongooseModule }                 from '@nestjs/mongoose';

// ── Schemas ───────────────────────────────────────────────────────────────────
import {
  Notification,
  NotificationSchema,
}                                         from './infrastructure/persistence/notification.schema';
import {
  NotificationOutbox,
  NotificationOutboxSchema,
}                                         from './infrastructure/outbox/notification-outbox.schema';
import {
  NotificationPreferences,
  NotificationPreferencesSchema,
}                                         from './infrastructure/preferences/notification-preferences.schema';

// ── Application services ──────────────────────────────────────────────────────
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

// ── Channels ──────────────────────────────────────────────────────────────────
import { InAppChannel }                    from './infrastructure/channels/in-app/in-app.channel';
import { PushChannel, DEVICE_TOKEN_STORE, IDeviceTokenStore }
  from './infrastructure/channels/push/push.channel';
import { EmailChannel }                    from './infrastructure/channels/email/email.channel';
import { FcmProvider }                     from './infrastructure/channels/push/providers/fcm.provider';
import { ApnsProvider }                    from './infrastructure/channels/push/providers/apns.provider';
import { NoopPushProvider }                from './infrastructure/channels/push/providers/noop-push.provider';

// ── Persistence ───────────────────────────────────────────────────────────────
import { NotificationRepository }          from './infrastructure/persistence/notification.repository';
import { NotificationPreferencesRepository }
  from './infrastructure/preferences/notification-preferences.repository';

// ── Presentation ──────────────────────────────────────────────────────────────
import { NotificationController }          from './presentation/controllers/notification.controller';

// ── Interfaces & tokens ───────────────────────────────────────────────────────
import { IRealtimeChannel }                from './domain/interfaces/notification-channel.interface';
import { IPushProvider }                   from './infrastructure/channels/push/providers/push-provider.interface';
import {
  NOTIFICATION_MODULE_OPTIONS,
  NOTIFICATION_REPOSITORY,
  NOTIFICATION_PREF_REPOSITORY,
  NOTIFICATION_FCM_PROVIDER,
  NOTIFICATION_APNS_PROVIDER,
  NOTIFICATION_REALTIME,
}                                          from './shared/constants/notification.constants';

// ─── Module options ───────────────────────────────────────────────────────────

export interface NotificationModuleOptions {
  /** Optional: override the real-time WebSocket channel. */
  realtimeChannel?: IRealtimeChannel;

  /** Optional: provide custom device token storage. */
  deviceTokenStore?: IDeviceTokenStore;

  /**
   * FCM config — if omitted, FCM falls back to FIREBASE_SERVICE_ACCOUNT_JSON env var.
   * Set to false to explicitly disable FCM and use NoopPushProvider.
   */
  fcm?: { serviceAccount?: string | object } | false;

  /**
   * APNs config — if omitted, APNs falls back to APNS_KEY / APNS_KEY_ID /
   * APNS_TEAM_ID / APNS_BUNDLE_ID env vars.
   * Set to false to explicitly disable APNs and use NoopPushProvider.
   */
  apns?: {
    key?:      string;
    keyId?:    string;
    teamId?:   string;
    bundleId?: string;
  } | false;
}

export interface NotificationModuleAsyncOptions {
  imports?:        DynamicModule['imports'];
  inject?:         InjectionToken[];
  useFactory:      (...args: unknown[]) => Promise<NotificationModuleOptions> | NotificationModuleOptions;
  extraProviders?: Provider[];
}

// ─── Mongoose feature modules ─────────────────────────────────────────────────

const MONGOOSE_FEATURE = MongooseModule.forFeature([
  { name: Notification.name,            schema: NotificationSchema            },
  { name: NotificationOutbox.name,      schema: NotificationOutboxSchema      },
  { name: NotificationPreferences.name, schema: NotificationPreferencesSchema },
]);

// ─── Core providers (shared between forRoot and forRootAsync) ─────────────────

function buildCoreProviders(): Provider[] {
  return [
    // ── Repositories (Mongoose — @InjectModel wired automatically)
    NotificationRepository,
    NotificationOutboxRepository,
    NotificationPreferencesRepository,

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
    NotificationOutboxProcessor,
    NotificationProducer,
    NotificationProcessor,
    NotificationListener,

    // ── Channels
    InAppChannel,
    PushChannel,
    EmailChannel,

    // Note: FcmProvider, ApnsProvider, NoopPushProvider are NOT listed here
    // because they are registered with named injection tokens below.
    // Adding them to core providers would create a second unkeyed instance.
  ];
}

/**
 * Build the options-derived providers for forRoot() (synchronous setup).
 *
 * BUG FIX vs original:
 *   The original registered NOTIFICATION_FCM_PROVIDER TWICE:
 *     1. { provide: NOTIFICATION_FCM_PROVIDER, useValue: undefined }
 *     2. { provide: NOTIFICATION_FCM_PROVIDER, useClass: FcmProvider }
 *   NestJS uses the LAST provider with a given token, but the first
 *   registration with useValue:undefined still caused unexpected behaviour
 *   in some NestJS versions (especially when combined with @Optional()).
 *   Fixed: a single conditional provider per token.
 */
function buildSyncOptionsProviders(options: NotificationModuleOptions): Provider[] {
  return [
    { provide: NOTIFICATION_MODULE_OPTIONS, useValue: options },

    // Repository aliases (Mongoose @InjectModel does the actual injection)
    { provide: NOTIFICATION_REPOSITORY,      useClass: NotificationRepository           },
    { provide: NOTIFICATION_PREF_REPOSITORY, useClass: NotificationPreferencesRepository },

    // ── FCM provider — single registration, no duplicate ──────────────────
    // FIX: Original had two providers for the same token (useValue:undefined
    // then useClass:FcmProvider). Now it is a single conditional entry.
    options.fcm !== false
      ? { provide: NOTIFICATION_FCM_PROVIDER, useClass: FcmProvider }
      : { provide: NOTIFICATION_FCM_PROVIDER, useValue: new NoopPushProvider() },

    // ── APNs provider ─────────────────────────────────────────────────────
    options.apns !== false
      ? { provide: NOTIFICATION_APNS_PROVIDER, useClass: ApnsProvider }
      : { provide: NOTIFICATION_APNS_PROVIDER, useValue: new NoopPushProvider() },

    // ── Realtime channel (optional) ───────────────────────────────────────
    {
      provide:  NOTIFICATION_REALTIME,
      useValue: options.realtimeChannel ?? null,
    },

    // ── Device token store (optional) ────────────────────────────────────
    {
      provide:  DEVICE_TOKEN_STORE,
      useValue: options.deviceTokenStore ?? null,
    },
  ];
}

// ─── Exported providers ───────────────────────────────────────────────────────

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

  /** Synchronous setup — use forRootAsync in production. */
  static forRoot(options: NotificationModuleOptions = {}): DynamicModule {
    return {
      module:      NotificationModule,
      imports:     [MONGOOSE_FEATURE],
      controllers: [NotificationController],
      providers: [
        ...buildSyncOptionsProviders(options),
        ...buildCoreProviders(),
      ],
      exports: EXPORTED_PROVIDERS,
    };
  }

  /** Async setup — supports factory functions and dependency injection. */
  static forRootAsync(asyncOptions: NotificationModuleAsyncOptions): DynamicModule {
    const optionsProvider: Provider = {
      provide:    NOTIFICATION_MODULE_OPTIONS,
      useFactory: asyncOptions.useFactory,
      inject:     (asyncOptions.inject ?? []) as InjectionToken[],
    };

    const dynamicProviders: Provider[] = [
      optionsProvider,

      // Repository aliases
      { provide: NOTIFICATION_REPOSITORY,      useClass: NotificationRepository           },
      { provide: NOTIFICATION_PREF_REPOSITORY, useClass: NotificationPreferencesRepository },

      // ── FCM provider ──────────────────────────────────────────────────
      // Factory pattern — reads options asynchronously, single registration.
      {
        provide:    NOTIFICATION_FCM_PROVIDER,
        useFactory: (opts: NotificationModuleOptions): IPushProvider =>
          opts.fcm !== false ? new FcmProvider(opts) : new NoopPushProvider(),
        inject: [NOTIFICATION_MODULE_OPTIONS],
      },

      // ── APNs provider ─────────────────────────────────────────────────
      {
        provide:    NOTIFICATION_APNS_PROVIDER,
        useFactory: (opts: NotificationModuleOptions): IPushProvider =>
          opts.apns !== false ? new ApnsProvider(opts) : new NoopPushProvider(),
        inject: [NOTIFICATION_MODULE_OPTIONS],
      },

      // ── Realtime channel ──────────────────────────────────────────────
      {
        provide:    NOTIFICATION_REALTIME,
        useFactory: (opts: NotificationModuleOptions) => opts.realtimeChannel ?? null,
        inject:     [NOTIFICATION_MODULE_OPTIONS],
      },

      // ── Device token store ────────────────────────────────────────────
      {
        provide:    DEVICE_TOKEN_STORE,
        useFactory: (opts: NotificationModuleOptions) => opts.deviceTokenStore ?? null,
        inject:     [NOTIFICATION_MODULE_OPTIONS],
      },
    ];

    return {
      module:      NotificationModule,
      imports:     [MONGOOSE_FEATURE, ...(asyncOptions.imports ?? [])],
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
