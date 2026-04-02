/**
 * notification.strategy.interface.ts
 *
 * Contract that every domain module strategy must implement.
 *
 * ─── How to add a new notification type ───────────────────────────────────
 *
 *   // posts/notifications/like.strategy.ts
 *   @Injectable()
 *   export class LikeNotificationStrategy implements INotificationStrategy {
 *     readonly type = 'post.like';
 *
 *     async shouldNotify(ctx: NotificationContext): Promise<boolean> {
 *       // Don't notify users about their own actions
 *       return ctx.notification.actorId !== ctx.notification.userId;
 *     }
 *
 *     buildPayload(ctx: NotificationContext): NotificationPayload {
 *       return {
 *         title: 'New like',
 *         body:  `${ctx.actorName ?? 'Someone'} liked your post`,
 *       };
 *     }
 *
 *     getChannels(): NotificationChannel[] {
 *       return [NotificationChannel.IN_APP, NotificationChannel.PUSH];
 *     }
 *
 *     getPriority(): NotificationPriority {
 *       return NotificationPriority.LOW;
 *     }
 *   }
 *
 *   // Register in posts.module.ts:
 *   onModuleInit() {
 *     this.registry.register(this.likeStrategy);
 *   }
 */

import { INotification }       from '../../domain/entities/notification.entity';
import { NotificationChannel } from '../../domain/enums/notification-channel.enum';
import { NotificationPriority } from '../../domain/enums/notification-priority.enum';

export interface NotificationContext {
  notification: INotification;
  actorName?:   string;
  entityData?:  Record<string, unknown>;
}

export interface NotificationPayload {
  title:      string;
  body:       string;
  imageUrl?:  string;
  actionUrl?: string;
  icon?:      string;
  data?:      Record<string, unknown>;
}

export interface INotificationStrategy {
  /** Unique notification type string this strategy handles. */
  readonly type: string;

  /**
   * Guards — return false to silently drop the notification.
   * Use for: self-action suppression, muted users, blocked accounts.
   */
  shouldNotify(ctx: NotificationContext): Promise<boolean>;

  /** Build the final localised title and body. */
  buildPayload(ctx: NotificationContext): NotificationPayload;

  /** Channels this type should be delivered on. */
  getChannels(ctx: NotificationContext): NotificationChannel[];

  /** Delivery priority — drives queue selection and BullMQ job priority. */
  getPriority(ctx: NotificationContext): NotificationPriority;
}
