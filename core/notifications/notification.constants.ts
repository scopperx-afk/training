/**
 * notification.constants.ts
 *
 * Single source of truth for every magic string and symbol in the module.
 * Never hardcode any of these elsewhere.
 */

// ─── DI Tokens ────────────────────────────────────────────────────────────────

export const NOTIFICATION_MODULE_OPTIONS  = Symbol('NOTIFICATION_MODULE_OPTIONS');
export const NOTIFICATION_REPOSITORY      = Symbol('NOTIFICATION_REPOSITORY');
export const NOTIFICATION_OUTBOX_REPO     = Symbol('NOTIFICATION_OUTBOX_REPO');
export const NOTIFICATION_PREF_REPOSITORY = Symbol('NOTIFICATION_PREF_REPOSITORY');
export const NOTIFICATION_REALTIME        = Symbol('NOTIFICATION_REALTIME');

/**
 * Push provider tokens — split by platform so both can be active simultaneously.
 * FIX: The original used a single NOTIFICATION_PUSH_PROVIDER which prevented
 * running FCM + APNs concurrently.
 */
export const NOTIFICATION_FCM_PROVIDER    = Symbol('NOTIFICATION_FCM_PROVIDER');
export const NOTIFICATION_APNS_PROVIDER   = Symbol('NOTIFICATION_APNS_PROVIDER');

// ─── Queue names ──────────────────────────────────────────────────────────────

export const NOTIFICATION_QUEUE_HIGH   = 'notifications.high'   as const;
export const NOTIFICATION_QUEUE_MEDIUM = 'notifications.medium' as const;
export const NOTIFICATION_QUEUE_LOW    = 'notifications.low'    as const;

export const NOTIFICATION_JOB = {
  SEND:  'notification.send',
  BATCH: 'notification.batch',
} as const;

// ─── Cache key builders ───────────────────────────────────────────────────────

export const CACHE_KEYS = {
  unreadCount:     (userId: string)                              => `notif:unread:${userId}`,
  idempotency:     (key: string)                                 => `notif:idem:${key}`,
  rateLimit:       (userId: string)                              => `notif:rl:${userId}`,
  rateLimitByType: (userId: string, type: string)                => `notif:rl:${userId}:${type}`,
  aggregation:     (userId: string, type: string, entityId: string) =>
                     `notif:agg:${userId}:${type}:${entityId}`,
  preferences:     (userId: string)                              => `notif:pref:${userId}`,
} as const;

// ─── TTLs (seconds) ───────────────────────────────────────────────────────────

export const TTL = {
  UNREAD_COUNT:  60,        // 1 minute — refreshed on create/read
  IDEMPOTENCY:   604_800,   // 7 days   — idempotency window
  RATE_LIMIT:    3_600,     // 1 hour   — rate limit window
  AGGREGATION:   30,        // 30 secs  — aggregation collapse window
  PREFERENCES:   900,       // 15 mins  — user pref cache
} as const;

// ─── Rate limits ──────────────────────────────────────────────────────────────

export const RATE_LIMITS = {
  PER_USER_PER_HOUR: 50,   // total across all types
  PER_TYPE_PER_HOUR: 10,   // same type (e.g. 10 'post.like' per hour)
} as const;

// ─── Outbox ───────────────────────────────────────────────────────────────────

export const OUTBOX_POLL_INTERVAL_MS = 5_000;   // poll every 5 seconds
export const OUTBOX_BATCH_SIZE       = 100;      // rows per sweep
export const OUTBOX_MAX_ATTEMPTS     = 3;        // before marking failed

// ─── Push ─────────────────────────────────────────────────────────────────────

export const PUSH_BATCH_SIZE = 500;   // FCM multicast hard limit
export const PUSH_MAX_RETRY  = 3;

// ─── Domain events ────────────────────────────────────────────────────────────

export const NOTIFICATION_EVENTS = {
  CREATED:    'notification.created',
  SENT:       'notification.sent',
  FAILED:     'notification.failed',
  READ:       'notification.read',
  ARCHIVED:   'notification.archived',
  BATCH_SENT: 'notification.batch_sent',
} as const;

// ─── WebSocket event names (forwarded to RealtimeService) ─────────────────────

export const REALTIME_NOTIFICATION_EVENT = 'notification.new'   as const;
export const REALTIME_BADGE_EVENT        = 'notification.badge' as const;
