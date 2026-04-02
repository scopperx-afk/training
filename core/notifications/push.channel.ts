/**
 * push.channel.ts
 *
 * Push delivery channel.
 *
 * Responsibilities:
 *   1. Load device tokens for the recipient from IDeviceTokenStore.
 *   2. Route tokens by platform: Android/web → FCM, iOS → APNs.
 *   3. Send via the configured providers (injected via DI).
 *   4. Clean up invalid tokens returned by providers (async, non-blocking).
 *   5. Record per-provider delivery metrics.
 *
 * BUG FIX (original code):
 *   The original code routed ALL tokens to a single NOTIFICATION_PUSH_PROVIDER,
 *   but the comments stated "Android → FCM, iOS → APNs". The actual routing
 *   logic was completely missing. This version implements proper platform routing:
 *   Android/web tokens go to FcmProvider, iOS tokens go to ApnsProvider.
 *   Both providers can be active simultaneously.
 *
 * DI wiring:
 *   Providers are injected via named tokens so the consumer can override:
 *   - NOTIFICATION_FCM_PROVIDER  (default: FcmProvider)
 *   - NOTIFICATION_APNS_PROVIDER (default: ApnsProvider)
 *   - DEVICE_TOKEN_STORE         (required — consumer implements)
 */

import { Injectable, Logger, Inject, Optional } from '@nestjs/common';
import { INotificationChannel, IChannelDeliveryResult }
  from '../../../domain/interfaces/notification-channel.interface';
import { INotification }       from '../../../domain/entities/notification.entity';
import { IPushProvider, IPushPayload }
  from './providers/push-provider.interface';
import { LoggerService }       from '../../../../logger/logger.service';
import { MetricsAdapter }      from '../../../../metrics/metrics.adapter';
import {
  NOTIFICATION_FCM_PROVIDER,
  NOTIFICATION_APNS_PROVIDER,
}                              from '../../../shared/constants/notification.constants';
import { NotificationChannel } from '../../../domain/enums/notification-channel.enum';

// ─── Device token store contract ─────────────────────────────────────────────

export interface DeviceToken {
  token:    string;
  platform: 'android' | 'ios' | 'web';
}

export interface IDeviceTokenStore {
  getTokens(userId: string): Promise<DeviceToken[]>;
  removeTokens(tokens: string[]): Promise<void>;
}

export const DEVICE_TOKEN_STORE = Symbol('DEVICE_TOKEN_STORE');

// ─── Channel ─────────────────────────────────────────────────────────────────

@Injectable()
export class PushChannel implements INotificationChannel {
  readonly channelName = NotificationChannel.PUSH;
  private readonly log: ReturnType<LoggerService['child']> | null;

  constructor(
    /** FCM — handles Android + web tokens */
    @Optional() @Inject(NOTIFICATION_FCM_PROVIDER)
    private readonly fcm: IPushProvider | null,

    /** APNs — handles iOS tokens */
    @Optional() @Inject(NOTIFICATION_APNS_PROVIDER)
    private readonly apns: IPushProvider | null,

    /** Consumer-provided device token storage */
    @Optional() @Inject(DEVICE_TOKEN_STORE)
    private readonly tokenStore: IDeviceTokenStore | null,

    @Optional() private readonly logger: LoggerService | null,
    @Optional() private readonly metrics: MetricsAdapter | null,
  ) {
    this.log = this.logger?.child('PushChannel') ?? null;
  }

  async send(notification: INotification): Promise<IChannelDeliveryResult> {
    if (!this.tokenStore) {
      this.log?.warn('No DEVICE_TOKEN_STORE injected — push channel inactive');
      return {
        success:    false,
        channel:    this.channelName,
        recipients: 0,
        error:      'No device token store configured',
      };
    }

    if (!this.fcm && !this.apns) {
      this.log?.warn('No push providers configured — push channel inactive');
      return {
        success:    false,
        channel:    this.channelName,
        recipients: 0,
        error:      'No push providers configured',
      };
    }

    // 1. Load device tokens
    let tokens: DeviceToken[];
    try {
      tokens = await this.tokenStore.getTokens(notification.userId);
    } catch (err) {
      this.log?.error('Failed to load device tokens', err as Error, {
        userId: notification.userId,
      });
      return {
        success:    false,
        channel:    this.channelName,
        recipients: 0,
        error:      err,
      };
    }

    if (tokens.length === 0) {
      this.log?.debug('No device tokens registered for user', {
        userId: notification.userId,
      });
      // Not a failure — user simply has no registered devices
      return { success: true, channel: this.channelName, recipients: 0 };
    }

    // 2. Partition tokens by platform
    const fcmTokens  = tokens
      .filter((t) => t.platform === 'android' || t.platform === 'web')
      .map((t) => t.token);

    const apnsTokens = tokens
      .filter((t) => t.platform === 'ios')
      .map((t) => t.token);

    // 3. Build the shared payload
    const payload: IPushPayload = {
      title:       notification.title,
      body:        notification.body,
      data:        this.serializeData(notification.data),
      clickAction: notification.data?.['actionUrl'] as string | undefined,
      icon:        notification.data?.['icon']      as string | undefined,
      badge:       notification.data?.['badge']     as number | undefined,
      androidChannel: notification.data?.['androidChannel'] as string | undefined,
    };

    // 4. Dispatch to providers in parallel
    const start = Date.now();
    const [fcmResult, apnsResult] = await Promise.allSettled([
      this.sendWithProvider(this.fcm,  fcmTokens,  payload, 'FCM'),
      this.sendWithProvider(this.apns, apnsTokens, payload, 'APNs'),
    ]);

    // 5. Tally results
    let totalSuccess = 0;
    let totalFailure = 0;
    const invalidTokens: string[] = [];

    for (const result of [fcmResult, apnsResult]) {
      if (result.status === 'fulfilled' && result.value) {
        totalSuccess += result.value.successCount;
        totalFailure += result.value.failureCount;
        invalidTokens.push(...result.value.invalidTokens);
      }
    }

    // 6. Async token cleanup — never blocks delivery response
    if (invalidTokens.length > 0) {
      this.tokenStore.removeTokens(invalidTokens).catch((err) => {
        this.log?.warn('Failed to remove invalid tokens', {
          error: String(err),
          count: invalidTokens.length,
        });
      });
    }

    const latencyMs = Date.now() - start;
    this.recordMetrics(totalSuccess, totalFailure, latencyMs);

    this.log?.debug('Push dispatch complete', {
      userId:   notification.userId,
      fcm:      fcmTokens.length,
      apns:     apnsTokens.length,
      success:  totalSuccess,
      failed:   totalFailure,
      invalid:  invalidTokens.length,
      latencyMs,
    });

    return {
      success:    totalSuccess > 0,
      channel:    this.channelName,
      recipients: totalSuccess,
      error:      totalFailure > 0
                    ? `${totalFailure} token(s) failed`
                    : undefined,
    };
  }

  // ─── Private helpers ──────────────────────────────────────────────────────

  private async sendWithProvider(
    provider:   IPushProvider | null,
    tokens:     string[],
    payload:    IPushPayload,
    providerName: string,
  ) {
    if (!provider || tokens.length === 0) return null;

    try {
      return await provider.send(tokens, payload);
    } catch (err) {
      this.log?.error(`${providerName} provider threw`, err as Error, {
        tokenCount: tokens.length,
      });
      return {
        successCount:  0,
        failureCount:  tokens.length,
        invalidTokens: [] as string[],
      };
    }
  }

  /** Serialize notification.data to Record<string, string> for FCM/APNs data fields. */
  private serializeData(
    data?: Record<string, unknown>,
  ): Record<string, string> | undefined {
    if (!data) return undefined;

    return Object.fromEntries(
      Object.entries(data).map(([k, v]) => [
        k,
        typeof v === 'string' ? v : JSON.stringify(v),
      ]),
    );
  }

  private recordMetrics(success: number, failure: number, latencyMs: number): void {
    if (!this.metrics) return;

    this.metrics.timing('notification.push.latency_ms', latencyMs);
    if (success > 0) this.metrics.increment('notification.push.sent',   success);
    if (failure > 0) this.metrics.increment('notification.push.failed', failure);
  }
}
