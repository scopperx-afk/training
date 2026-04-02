/**
 * index.ts — Public API of the Notifications module.
 *
 * Import from this file in consumer modules and feature modules.
 * Do NOT import from internal paths — they may change without notice.
 */

// ─── Module ───────────────────────────────────────────────────────────────────
export { NotificationModule }              from './notification.module';
export type {
  NotificationModuleOptions,
  NotificationModuleAsyncOptions,
}                                          from './notification.module';

// ─── Public services ──────────────────────────────────────────────────────────
export { NotificationService }             from './application/services/notification.service';
export { NotificationPreferencesService }  from './application/services/notification-preferences.service';
export { NotificationMetricsService }      from './application/services/notification-metrics.service';
export { StrategiesRegistry }              from './application/strategies/strategies.registry';

// ─── Strategy contract ────────────────────────────────────────────────────────
export type {
  INotificationStrategy,
  NotificationContext,
  NotificationPayload,
}                                          from './application/strategies/notification.strategy.interface';

// ─── DTOs ─────────────────────────────────────────────────────────────────────
export type { CreateNotificationDto }      from './application/dto/create-notification.dto';
export type {
  DispatchNotificationDto,
  BatchNotificationDto,
}                                          from './application/dto/dispatch-notification.dto';

// ─── Domain types ─────────────────────────────────────────────────────────────
export type { INotification }              from './domain/entities/notification.entity';
export type { INotificationOutbox }        from './domain/entities/notification-outbox.entity';
export type { INotificationRepository }    from './domain/interfaces/notification.repository.interface';
export type {
  INotificationFilters,
  NotificationCursor,
}                                          from './domain/interfaces/notification.repository.interface';
export type {
  INotificationChannel,
  IRealtimeChannel,
  IChannelDeliveryResult,
}                                          from './domain/interfaces/notification-channel.interface';
export type {
  INotificationPreferences,
  INotificationPreferencesRepository,
  IChannelPreference,
  ITypePreference,
}                                          from './domain/interfaces/notification-preferences.repository.interface';

// ─── Enums ────────────────────────────────────────────────────────────────────
export { NotificationChannel }             from './domain/enums/notification-channel.enum';
export { NotificationStatus }              from './domain/enums/notification-status.enum';
export { NotificationPriority }            from './domain/enums/notification-priority.enum';
export type { NotificationType }           from './domain/enums/notification-type.enum';
export { BaseNotificationTypes }           from './domain/enums/notification-type.enum';

// ─── Push provider contract ───────────────────────────────────────────────────
export type {
  IPushProvider,
  IPushPayload,
  IPushResult,
}                                          from './infrastructure/channels/push/providers/push-provider.interface';
export type { IDeviceTokenStore, DeviceToken }
  from './infrastructure/channels/push/push.channel';
export { DEVICE_TOKEN_STORE }              from './infrastructure/channels/push/push.channel';

// ─── Cursor pagination helper ─────────────────────────────────────────────────
/**
 * Exported so consumers can encode/decode cursors consistently if they need
 * to pass cursors through external systems (e.g. mobile clients, BFF layers).
 * Most consumers should just pass the `nextCursor` value from the list response
 * directly back as `cursor` in the next request — no manual encoding needed.
 */
export { NotificationRepository }          from './infrastructure/persistence/notification.repository';

// ─── DI tokens ────────────────────────────────────────────────────────────────
export {
  NOTIFICATION_MODULE_OPTIONS,
  NOTIFICATION_REPOSITORY,
  NOTIFICATION_PREF_REPOSITORY,
  NOTIFICATION_FCM_PROVIDER,
  NOTIFICATION_APNS_PROVIDER,
  NOTIFICATION_REALTIME,
  NOTIFICATION_EVENTS,
  REALTIME_NOTIFICATION_EVENT,
  REALTIME_BADGE_EVENT,
  NOTIFICATION_QUEUE_HIGH,
  NOTIFICATION_QUEUE_MEDIUM,
  NOTIFICATION_QUEUE_LOW,
  NOTIFICATION_JOB,
}                                          from './shared/constants/notification.constants';

// ─── Controller types (for consumers building custom controllers) ──────────────
export type {
  AuthenticatedUser,
  AuthenticatedRequest,
}                                          from './presentation/controllers/notification.controller.types';

// ─── Utilities ────────────────────────────────────────────────────────────────
export {
  buildIdempotencyKey,
  buildPushIdempotencyKey,
  formatAggregatedBody,
  isoNow,
  generateId,
  chunk,
  isQuietHour,
  safeJsonParse,
}                                          from './shared/utils/notification.util';

// ─── Templates ────────────────────────────────────────────────────────────────
export type { IPushTemplate }              from './application/templates/push/base.push.template';
export type { IInAppTemplate }             from './application/templates/in-app/base.inapp.template';
export { TemplateRenderer }                from './application/templates/template.renderer';
