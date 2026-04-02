/**
 * push.channel.ts
 *
 * Push delivery channel.
 * Orchestrates FCM and APNs providers.
 *
 * Responsibilities:
 *   - Load device tokens per userId from DB
 *   - Route Android tokens → FCM, iOS tokens → APNs
 *   - Clean up invalid tokens returned by providers
 *   - Record delivery metrics via LoggerService
 *
 * Device token storage is injected via NOTIFICATION_PUSH_PROVIDER token,
 * keeping this channel decoupled from the DB schema.
 */

import { Injectable, Logger, Inject, Optional } from '@nestjs/common';
import { INotificationChannel, IChannelDeliveryResult }
  from '../../../domain/interfaces/notification-channel.interface';
import { INotification }         from '../../../domain/entities/notification.entity';
import { IPushProvider }         from './providers/push-provider.interface';
import { LoggerService }         from '../../../../logger/logger.service';
import { MetricsAdapter }        from '../../../../metrics/metrics.adapter';
import {
  NOTIFICATION_PUSH_PROVIDER,
  NOTIFICATION_MODULE_OPTIONS,
} from '../../../shared/constants/notification.constants';
import { NotificationModuleOptions } from '../../../notification.module';
import { NotificationChannel }   from '../../../domain/enums/notification-channel.enum';

/** Pluggable device-token store — consumer provides via DI. */
export interface IDeviceTokenStore {
  getTokens(userId: string): Promise<Array<{ token: string; platform: 'android' | 'ios' }>>;
  removeTokens(tokens: string[]): Promise<void>;
}

export const DEVICE_TOKEN_STORE = Symbol('DEVICE_TOKEN_STORE');

@Injectable()
export class PushChannel implements INotificationChannel {
  readonly channelName = NotificationChannel.PUSH;
  private readonly log: ReturnType<LoggerService['child']> | null;

  constructor(
    @Inject(NOTIFICATION_PUSH_PROVIDER) private readonly provider: IPushProvider,
    @Optional() @Inject(DEVICE_TOKEN_STORE) private readonly tokenStore: IDeviceTokenStore | null,
    @Optional() private readonly logger: LoggerService | null,
    @Optional() private readonly metrics: MetricsAdapter | null,
  ) {
    this.log = this.logger?.child('PushChannel') ?? null;
  }

  async send(notification: INotification): Promise<IChannelDeliveryResult> {
    const start = Date.now();

    if (!this.tokenStore) {
      this.log?.warn('No DEVICE_TOKEN_STORE injected — push channel inactive');
      return { success: false, channel: this.channelName, recipients: 0,
        error: 'No token store' };
    }

    let tokens: Array<{ token: string; platform: 'android' | 'ios' }>;
    try {
      tokens = await this.tokenStore.getTokens(notification.userId);
    } catch (err) {
      this.log?.error('Failed to load device tokens', err, { userId: notification.userId });
      return { success: false, channel: this.channelName, recipients: 0, error: err };
    }

    if (tokens.length === 0) {
      this.log?.debug('No device tokens for user', { userId: notification.userId });
      return { success: true, channel: this.channelName, recipients: 0 };
    }

    const payload = {
      title:     notification.title,
      body:      notification.body,
      data:      this.serializeData(notification.data),
      clickAction: (notification.data?.['actionUrl'] as string) || undefined,
    };

    // All tokens route to the single provider (FCM handles Android + web,
    // APNs handles iOS). The consumer wires up the correct provider via DI.
    const allTokens = tokens.map((t) => t.token);
    const result    = await this.provider.send(allTokens, payload);

    // Async token cleanup — never blocks delivery response
    if (result.invalidTokens.length > 0) {
      this.tokenStore.removeTokens(result.invalidTokens).catch((err) => {
        this.log?.warn('Token cleanup failed', { error: String(err), count: result.invalidTokens.length });
      });
    }

    const latencyMs = Date.now() - start;
    this.metrics?.timing('notification.push.latency_ms', latencyMs, { provider: this.provider.providerName });
    this.metrics?.increment('notification.push.sent', result.successCount, { provider: this.provider.providerName });
    if (result.failureCount > 0) {
      this.metrics?.increment('notification.push.failed', result.failureCount, { provider: this.provider.providerName });
    }

    this.log?.debug('Push sent', {
      userId:      notification.userId,
      provider:    this.provider.providerName,
      tokens:      allTokens.length,
      success:     result.successCount,
      failed:      result.failureCount,
      invalid:     result.invalidTokens.length,
      latencyMs,
    });

    return {
      success:    result.successCount > 0,
      channel:    this.channelName,
      recipients: result.successCount,
      error:      result.failureCount > 0 ? `${result.failureCount} tokens failed` : undefined,
    };
  }

  private serializeData(
    data?: Record<string, unknown>,
  ): Record<string, string> | undefined {
    if (!data) return undefined;
    const result: Record<string, string> = {};
    for (const [k, v] of Object.entries(data)) {
      result[k] = typeof v === 'string' ? v : JSON.stringify(v);
    }
    return result;
  }
}
