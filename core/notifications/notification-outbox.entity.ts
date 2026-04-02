/**
 * notification-outbox.entity.ts
 *
 * Domain object for an outbox row — written atomically alongside the Notification.
 * The OutboxProcessor polls this collection and enqueues delivery jobs,
 * guaranteeing at-least-once delivery even if the process crashes mid-flight.
 */

export interface INotificationOutbox {
  id:              string;
  notificationId:  string;
  attempts:        number;
  /** ISO-8601 — set once the delivery job is successfully enqueued. */
  processedAt?:    string;
  /** ISO-8601 — set after OUTBOX_MAX_ATTEMPTS have been exhausted. */
  failedAt?:       string;
  createdAt:       string;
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

  get isExhausted(): boolean {
    return !!this.failedAt;
  }
}
