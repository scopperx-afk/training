/**
 * notification-channel.interface.ts
 *
 * Contracts for notification delivery channels and the realtime bridge.
 */

import { INotification }       from '../entities/notification.entity';
import { NotificationChannel } from '../enums/notification-channel.enum';

// ─── Delivery result ──────────────────────────────────────────────────────────

export interface IChannelDeliveryResult {
  success:     boolean;
  channel:     NotificationChannel;
  /** Number of recipients successfully reached. */
  recipients:  number;
  /** Error detail when success=false. */
  error?:      unknown;
}

// ─── Channel contract ─────────────────────────────────────────────────────────

export interface INotificationChannel {
  /** Must match a NotificationChannel enum value. */
  readonly channelName: NotificationChannel;

  /**
   * Deliver a notification through this channel.
   * This method MUST NOT throw — return an error result instead.
   */
  send(notification: INotification): Promise<IChannelDeliveryResult>;
}

// ─── Realtime bridge ──────────────────────────────────────────────────────────

/**
 * Thin interface over whatever WebSocket library is in use.
 * Wire the concrete implementation via NOTIFICATION_REALTIME token:
 *   { provide: NOTIFICATION_REALTIME, useExisting: RealtimeService }
 */
export interface IRealtimeChannel {
  /**
   * Emit an event to all sessions belonging to a user.
   * @param userId  Target user ID.
   * @param event   Event name (e.g. 'notification.new').
   * @param payload Arbitrary JSON-serializable payload.
   */
  emitToUser(userId: string, event: string, payload: unknown): void;
}
