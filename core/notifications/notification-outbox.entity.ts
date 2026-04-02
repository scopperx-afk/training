/**
 * notification-outbox.entity.ts
 *
 * Outbox record written atomically alongside the Notification in the same
 * DB transaction. The OutboxProcessor polls this table and enqueues delivery
 * jobs, guaranteeing at-least-once delivery even if the process crashes
 * between "notification saved" and "job enqueued".
 */

export interface INotificationOutbox {
  id:             string;
  notificationId: string;
  attempts:       number;
  processedAt?:   string;   // ISO-8601 — set once the job is enqueued
  failedAt?:      string;   // ISO-8601 — set after OUTBOX_MAX_ATTEMPTS
  createdAt:      string;
}

export class NotificationOutboxEntity implements INotificationOutbox {
  id:             string;
  notificationId: string;
  attempts:       number;
  processedAt?:   string;
  failedAt?:      string;
  createdAt:      string;

  constructor(props: INotificationOutbox) {
    Object.assign(this, props);
  }

  get isPending(): boolean {
    return !this.processedAt && !this.failedAt;
  }
}
