/**
 * notification-priority.enum.ts
 *
 * Maps to BullMQ job priority levels:
 *   HIGH   → 2  — mentions, DMs, security alerts (deliver immediately)
 *   MEDIUM → 3  — comments, replies
 *   LOW    → 4  — likes, follows, batch broadcast
 */
export enum NotificationPriority {
  HIGH   = 'HIGH',
  MEDIUM = 'MEDIUM',
  LOW    = 'LOW',
}

/** Maps notification priority → BullMQ queue name. */
export const PRIORITY_QUEUE_MAP: Record<NotificationPriority, string> = {
  [NotificationPriority.HIGH]:   'notifications.high',
  [NotificationPriority.MEDIUM]: 'notifications.medium',
  [NotificationPriority.LOW]:    'notifications.low',
};

/** Maps notification priority → BullMQ numeric job priority. */
export const PRIORITY_JOB_LEVEL_MAP: Record<NotificationPriority, number> = {
  [NotificationPriority.HIGH]:   2,
  [NotificationPriority.MEDIUM]: 3,
  [NotificationPriority.LOW]:    4,
};
