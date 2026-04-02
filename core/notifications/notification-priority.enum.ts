/**
 * notification-priority.enum.ts
 *
 * Maps to JobPriorityLevel from the queue module:
 *   HIGH   → JobPriorityLevel.HIGH   (2) — mentions, DMs, security
 *   MEDIUM → JobPriorityLevel.NORMAL (3) — comments, replies
 *   LOW    → JobPriorityLevel.LOW    (4) — likes, follows
 */
export enum NotificationPriority {
  HIGH   = 'HIGH',
  MEDIUM = 'MEDIUM',
  LOW    = 'LOW',
}

/** Maps notification priority → queue name. */
export const PRIORITY_QUEUE_MAP: Record<NotificationPriority, string> = {
  [NotificationPriority.HIGH]:   'notifications.high',
  [NotificationPriority.MEDIUM]: 'notifications.medium',
  [NotificationPriority.LOW]:    'notifications.low',
};

/** Maps notification priority → BullMQ/Queue job priority number. */
export const PRIORITY_JOB_LEVEL_MAP: Record<NotificationPriority, number> = {
  [NotificationPriority.HIGH]:   2,
  [NotificationPriority.MEDIUM]: 3,
  [NotificationPriority.LOW]:    4,
};
