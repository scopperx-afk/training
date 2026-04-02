// ─── Module ───────────────────────────────────────────────────────────────────
export { NotificationModule }               from './notification.module';
export type { NotificationModuleOptions, NotificationModuleAsyncOptions }
  from './notification.module';

// ─── Public services ──────────────────────────────────────────────────────────
export { NotificationService }              from './application/services/notification.service';
export { NotificationPreferencesService }   from './application/services/notification-preferences.service';
export { NotificationMetricsService }       from './application/services/notification-metrics.service';
export { StrategiesRegistry }               from './application/strategies/strategies.registry';

// ─── Strategy contract (domain modules implement this) ───────────────────────
export type { INotificationStrategy, NotificationContext, NotificationPayload }
  from './application/strategies/notification.strategy.interface';

// ─── DTOs ─────────────────────────────────────────────────────────────────────
export type { CreateNotificationDto }       from './application/dto/create-notification.dto';
export type { DispatchNotificationDto, BatchNotificationDto }
  from './application/dto/dispatch-notification.dto';

// ─── Domain types ─────────────────────────────────────────────────────────────
export type { INotification }               from './domain/entities/notification.entity';
export type { INotificationRepository }     from './domain/interfaces/notification.repository.interface';
export type { INotificationChannel, IRealtimeChannel, IChannelDeliveryResult }
  from './domain/interfaces/notification-channel.interface';
export type { INotificationPreferences, INotificationPreferencesRepository }
  from './domain/interfaces/notification-preferences.repository.interface';

// ─── Enums ────────────────────────────────────────────────────────────────────
export { NotificationChannel }              from './domain/enums/notification-channel.enum';
export { NotificationStatus }               from './domain/enums/notification-status.enum';
export { NotificationPriority }             from './domain/enums/notification-priority.enum';
export type { NotificationType }            from './domain/enums/notification-type.enum';
export { BaseNotificationTypes }            from './domain/enums/notification-type.enum';

// ─── Push provider contract (for custom implementations) ──────────────────────
export type { IPushProvider, IPushPayload, IPushResult }
  from './infrastructure/channels/push/providers/push-provider.interface';
export type { IDeviceTokenStore }           from './infrastructure/channels/push/push.channel';
export { DEVICE_TOKEN_STORE }               from './infrastructure/channels/push/push.channel';

// ─── DI tokens (for advanced wiring) ──────────────────────────────────────────
export {
  NOTIFICATION_MODULE_OPTIONS,
  NOTIFICATION_REPOSITORY,
  NOTIFICATION_PREF_REPOSITORY,
  NOTIFICATION_PUSH_PROVIDER,
  NOTIFICATION_REALTIME,
  NOTIFICATION_EVENTS,
  REALTIME_NOTIFICATION_EVENT,
  REALTIME_BADGE_EVENT,
  NOTIFICATION_QUEUE_HIGH,
  NOTIFICATION_QUEUE_MEDIUM,
  NOTIFICATION_QUEUE_LOW,
  NOTIFICATION_JOB,
} from './shared/constants/notification.constants';

// ─── Utils (for domain modules building notifications) ────────────────────────
export {
  buildIdempotencyKey,
  formatAggregatedBody,
  isoNow,
  generateId,
  chunk,
} from './shared/utils/notification.util';

// ─── Templates ────────────────────────────────────────────────────────────────
export type { IPushTemplate }               from './application/templates/push/base.push.template';
export type { IInAppTemplate }              from './application/templates/in-app/base.inapp.template';
export { TemplateRenderer }                 from './application/templates/template.renderer';
