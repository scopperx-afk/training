/**
 * strategies.registry.ts
 *
 * Global in-memory registry for INotificationStrategy implementations.
 *
 * Domain modules call registry.register() in their onModuleInit() hook.
 * NotificationService resolves the correct strategy for each notification type.
 *
 * Thread safety:
 *   Node.js is single-threaded — the Map is safe for concurrent reads/writes
 *   within a single process. No locking needed.
 *
 * Duplicate registration (same type string) overwrites silently.
 * This is intentional: it allows module hot-reload in development without restart.
 *
 * Default strategy:
 *   When no domain module has registered a strategy for a given type, the
 *   DEFAULT_STRATEGY is returned. It:
 *     - Always allows delivery (shouldNotify → true)
 *     - Uses the title/body passed directly to create()
 *     - Delivers only to IN_APP (conservative default)
 *     - Uses MEDIUM priority
 *
 * ─── Usage in a domain module ─────────────────────────────────────────────
 *
 *   @Module({ providers: [LikeNotificationStrategy] })
 *   export class PostsModule implements OnModuleInit {
 *     constructor(
 *       private readonly registry: StrategiesRegistry,
 *       private readonly likeStrategy: LikeNotificationStrategy,
 *     ) {}
 *
 *     onModuleInit() {
 *       this.registry.register(this.likeStrategy);
 *     }
 *   }
 */

import { Injectable, Logger }              from '@nestjs/common';
import {
  INotificationStrategy,
  NotificationContext,
  NotificationPayload,
}                                          from './notification.strategy.interface';
import { NotificationChannel }             from '../../domain/enums/notification-channel.enum';
import { NotificationPriority }            from '../../domain/enums/notification-priority.enum';

const DEFAULT_STRATEGY: INotificationStrategy = {
  type: '__default__',
  shouldNotify:  async (): Promise<boolean>          => true,
  buildPayload:  (ctx: NotificationContext): NotificationPayload => ({
    title: ctx.notification.title,
    body:  ctx.notification.body,
  }),
  getChannels:   (): NotificationChannel[]           => [NotificationChannel.IN_APP],
  getPriority:   (): NotificationPriority            => NotificationPriority.MEDIUM,
};

@Injectable()
export class StrategiesRegistry {
  private readonly logger   = new Logger(StrategiesRegistry.name);
  private readonly registry = new Map<string, INotificationStrategy>();

  register(strategy: INotificationStrategy): void {
    const isUpdate = this.registry.has(strategy.type);
    this.registry.set(strategy.type, strategy);
    this.logger.log(
      isUpdate
        ? `Strategy updated for type: "${strategy.type}"`
        : `Strategy registered for type: "${strategy.type}"`,
    );
  }

  /**
   * Resolve a strategy for the given type.
   * Falls back to DEFAULT_STRATEGY when none is registered.
   */
  resolve(type: string): INotificationStrategy {
    return this.registry.get(type) ?? DEFAULT_STRATEGY;
  }

  has(type: string): boolean {
    return this.registry.has(type);
  }

  registeredTypes(): string[] {
    return [...this.registry.keys()];
  }
}
