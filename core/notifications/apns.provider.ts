/**
 * apns.provider.ts
 *
 * Apple Push Notification service provider.
 * Uses @parse/node-apn (HTTP/2 multiplexed).
 *
 * Install: npm install @parse/node-apn
 * Config: set APNS_KEY, APNS_KEY_ID, APNS_TEAM_ID env vars.
 *
 * Key design choices:
 *   - Parallel sends (Promise.allSettled) — HTTP/2 multiplexing handles concurrency.
 *   - Extracts Unregistered / BadDeviceToken for cleanup.
 *   - Separates sandbox vs production via APNS_PRODUCTION env var.
 */

import { Injectable, Logger, OnModuleInit, Inject } from '@nestjs/common';
import { IPushProvider, IPushPayload, IPushResult }  from './push-provider.interface';
import { NOTIFICATION_MODULE_OPTIONS }               from '../../../../shared/constants/notification.constants';
import { NotificationModuleOptions }                 from '../../../../notification.module';

const APNS_INVALID_REASONS = new Set([
  'Unregistered',
  'BadDeviceToken',
  'DeviceTokenNotForTopic',
  'MissingDeviceToken',
]);

@Injectable()
export class ApnsProvider implements IPushProvider, OnModuleInit {
  readonly providerName = 'APNs';
  private readonly logger = new Logger(ApnsProvider.name);
  private provider: unknown = null;
  private bundleId = '';

  constructor(
    @Inject(NOTIFICATION_MODULE_OPTIONS)
    private readonly options: NotificationModuleOptions,
  ) {}

  async onModuleInit(): Promise<void> {
    const cfg = this.options.apns;
    const key     = cfg?.key      ?? process.env['APNS_KEY'];
    const keyId   = cfg?.keyId    ?? process.env['APNS_KEY_ID'];
    const teamId  = cfg?.teamId   ?? process.env['APNS_TEAM_ID'];
    const bundleId = cfg?.bundleId ?? process.env['APNS_BUNDLE_ID'];

    if (!key || !keyId || !teamId || !bundleId) {
      this.logger.warn('APNs not configured — iOS push disabled. Set APNS_KEY, APNS_KEY_ID, APNS_TEAM_ID, APNS_BUNDLE_ID.');
      return;
    }

    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const apn = require('@parse/node-apn') as {
        Provider: new (opts: object) => unknown;
      };

      this.provider = new apn.Provider({
        token: { key, keyId, teamId },
        production: process.env['APNS_PRODUCTION'] === 'true',
      });

      this.bundleId = bundleId;
      this.logger.log('APNs provider initialized ✓');
    } catch (err) {
      this.logger.error(`APNs init failed: ${String(err)}`);
    }
  }

  async send(tokens: string[], payload: IPushPayload): Promise<IPushResult> {
    if (!this.provider || tokens.length === 0) {
      return { successCount: 0, failureCount: tokens.length, invalidTokens: [] };
    }

    const provider = this.provider as {
      send(notification: unknown, token: string): Promise<{ sent: unknown[]; failed: Array<{ device: string; response?: { reason?: string } }> }>;
    };

    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const apn = require('@parse/node-apn') as {
      Notification: new () => {
        alert: { title: string; body: string };
        badge: number;
        topic: string;
        payload: Record<string, unknown>;
      };
    };

    const notification        = new apn.Notification();
    notification.alert        = { title: payload.title, body: payload.body };
    notification.badge        = payload.badge ?? 1;
    notification.topic        = this.bundleId;
    notification.payload      = payload.data ? { ...payload.data } : {};

    // Parallel HTTP/2 sends — APNs multiplexes efficiently
    const results = await Promise.allSettled(
      tokens.map((token) => provider.send(notification, token)),
    );

    let successCount = 0;
    let failureCount = 0;
    const invalidTokens: string[] = [];

    results.forEach((result, i) => {
      if (result.status === 'fulfilled') {
        const { sent, failed } = result.value;
        successCount += sent.length;
        failureCount += failed.length;

        failed.forEach((f) => {
          if (f.response?.reason && APNS_INVALID_REASONS.has(f.response.reason)) {
            invalidTokens.push(f.device);
          }
        });
      } else {
        failureCount++;
        this.logger.warn(`APNs send failed for token ${tokens[i]}: ${String(result.reason)}`);
      }
    });

    this.logger.debug(`APNs: sent=${successCount} failed=${failureCount} invalid=${invalidTokens.length}`);
    return { successCount, failureCount, invalidTokens };
  }
}
