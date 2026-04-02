/**
 * notification.constants.ts
 *
 * Single source of truth for every magic string in the Notifications module.
 */

// ─── DI Tokens ────────────────────────────────────────────────────────────────

export const NOTIFICATION_MODULE_OPTIONS  = Symbol('NOTIFICATION_MODULE_OPTIONS');
export const NOTIFICATION_REPOSITORY      = Symbol('NOTIFICATION_REPOSITORY');
export const NOTIFICATION_OUTBOX_REPO     = Symbol('NOTIFICATION_OUTBOX_REPO');
export const NOTIFICATION_PUSH_PROVIDER   = Symbol('NOTIFICATION_PUSH_PROVIDER');
export const NOTIFICATION_REALTIME        = Symbol('NOTIFICATION_REALTIME');
export const NOTIFICATION_PREF_REPOSITORY = Symbol('NOTIFICATION_PREF_REPOSITORY');

// ─── Queue ────────────────────────────────────────────────────────────────────

export const NOTIFICATION_QUEUE_HIGH   = 'notifications.high'   as const;
export const NOTIFICATION_QUEUE_MEDIUM = 'notifications.medium' as const;
export const NOTIFICATION_QUEUE_LOW    = 'notifications.low'    as const;

export const NOTIFICATION_JOB = {
  SEND:  'notification.send',
  BATCH: 'notification.batch',
} as const;

// ─── Cache Key Builders ───────────────────────────────────────────────────────

export const CACHE_KEYS = {
  unreadCount:       (userId: string) => `notif:unread:${userId}`,
  idempotency:       (key: string)    => `notif:idem:${key}`,
  rateLimit:         (userId: string) => `notif:rl:${userId}`,
  rateLimitByType:   (userId: string, type: string) => `notif:rl:${userId}:${type}`,
  aggregation:       (userId: string, type: string, entityId: string) =>
                       `notif:agg:${userId}:${type}:${entityId}`,
  preferences:       (userId: string) => `notif:pref:${userId}`,
} as const;

// ─── TTLs (seconds) ───────────────────────────────────────────────────────────

export const TTL = {
  UNREAD_COUNT:     60,          // 1 minute
  IDEMPOTENCY:      604_800,     // 7 days
  RATE_LIMIT:       3_600,       // 1 hour
  AGGREGATION:      30,          // 30 second window
  PREFERENCES:      900,         // 15 minutes
} as const;

// ─── Rate Limits ──────────────────────────────────────────────────────────────

export const RATE_LIMITS = {
  PER_USER_PER_HOUR:      50,    // total notifications
  PER_TYPE_PER_HOUR:      10,    // same type
} as const;

// ─── Outbox ───────────────────────────────────────────────────────────────────

export const OUTBOX_POLL_INTERVAL_MS  = 5_000;   // poll every 5s
export const OUTBOX_BATCH_SIZE        = 100;      // rows per sweep
export const OUTBOX_MAX_ATTEMPTS      = 3;

// ─── Push ─────────────────────────────────────────────────────────────────────

export const PUSH_BATCH_SIZE         = 500;       // FCM multicast limit
export const PUSH_MAX_RETRY          = 3;

// ─── Events (published on EventBus after delivery) ────────────────────────────

export const NOTIFICATION_EVENTS = {
  CREATED:        'notification.created',
  SENT:           'notification.sent',
  FAILED:         'notification.failed',
  READ:           'notification.read',
  ARCHIVED:       'notification.archived',
  BATCH_SENT:     'notification.batch_sent',
} as const;

// ─── In-app event name (forwarded to RealtimeService) ─────────────────────────

export const REALTIME_NOTIFICATION_EVENT = 'notification.new';
export const REALTIME_BADGE_EVENT        = 'notification.badge';
