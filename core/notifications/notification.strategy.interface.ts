/**
 * notification.strategy.interface.ts
 *
 * Contract every domain-module strategy must implement.
 *
 * Each domain module (posts, followers, chat…) registers one or more
 * strategies here. The NotificationDispatcherService resolves the strategy
 * for each incoming notification type and delegates to it.
 *
 * ─── How to add a new type (e.g. in a "posts" module) ─────────────────────
 *
 *   // posts/notifications/like.strategy.ts
 *   @Injectable()
 *   export class LikeNotificationStrategy implements INotificationStrategy {
 *     readonly type = 'post.like';
 *
 *     async shouldNotify(ctx: NotificationContext): Promise<boolean> {
 *       return ctx.actorId !== ctx.notification.userId; // don't notify self
 *     }
 *
 *     buildPayload(ctx: NotificationContext) {
 *       return { title: 'New like', body: `${ctx.actorName} liked your post` };
 *     }
 *
 *     getChannels() {
 *       return [NotificationChannel.IN_APP, NotificationChannel.PUSH];
 *     }
 *
 *     getPriority() { return NotificationPriority.LOW; }
 *   }
 *
 *   // posts.module.ts — register on module init:
 *   constructor(private readonly registry: StrategiesRegistry,
 *               private readonly likeStrategy: LikeNotificationStrategy) {}
 *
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
  title: string;
  body:  string;
  imageUrl?: string;
  actionUrl?: string;
  icon?: string;
  data?: Record<string, unknown>;
}

export interface INotificationStrategy {
  /** Unique notification type string this strategy handles. */
  readonly type: string;

  /**
   * Whether the notification should be delivered.
   * Use for: self-action suppression, muted users, blocked accounts.
   * Return false to silently skip delivery.
   */
  shouldNotify(ctx: NotificationContext): Promise<boolean>;

  /** Builds the final title/body for the notification. */
  buildPayload(ctx: NotificationContext): NotificationPayload;

  /** Returns the channels this type should be delivered on. */
  getChannels(ctx: NotificationContext): NotificationChannel[];

  /** Returns the delivery priority. */
  getPriority(ctx: NotificationContext): NotificationPriority;
}
