/**
 * strategies.registry.ts
 *
 * Global registry for notification strategies.
 * Domain modules call registry.register() in their onModuleInit().
 *
 * Thread-safe for Node.js single-threaded model.
 * Duplicate registration (same type) overwrites silently — intentional,
 * allows module hot-reload without restart in development.
 */

import { Injectable, Logger } from '@nestjs/common';
import { INotificationStrategy, NotificationContext, NotificationPayload }
  from './notification.strategy.interface';
import { NotificationChannel }  from '../../domain/enums/notification-channel.enum';
import { NotificationPriority } from '../../domain/enums/notification-priority.enum';

/** Default strategy — used when no domain module has registered one for the type. */
const DEFAULT_STRATEGY: INotificationStrategy = {
  type: '__default__',
  async shouldNotify(): Promise<boolean>     { return true; },
  buildPayload(ctx): NotificationPayload {
    return { title: ctx.notification.title, body: ctx.notification.body };
  },
  getChannels(): NotificationChannel[]       { return [NotificationChannel.IN_APP]; },
  getPriority(): NotificationPriority        { return NotificationPriority.MEDIUM; },
};

@Injectable()
export class StrategiesRegistry {
  private readonly logger   = new Logger(StrategiesRegistry.name);
  private readonly registry = new Map<string, INotificationStrategy>();

  /**
   * Register a strategy for a notification type.
   * Called by domain modules in their onModuleInit().
   */
  register(strategy: INotificationStrategy): void {
    this.registry.set(strategy.type, strategy);
    this.logger.log(`Strategy registered for type: "${strategy.type}"`);
  }

  /**
   * Resolve a strategy for a type.
   * Falls back to DEFAULT_STRATEGY if none registered.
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
