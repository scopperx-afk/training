/**
 * apns.provider.ts
 *
 * Apple Push Notification service provider (HTTP/2 multiplexed).
 * Handles iOS device tokens.
 *
 * Install: npm install @parse/node-apn
 * Config:  APNS_KEY, APNS_KEY_ID, APNS_TEAM_ID, APNS_BUNDLE_ID env vars
 *          OR pass apns.{} config in NotificationModuleOptions.
 *
 * Key design choices:
 *   - Parallel sends via Promise.allSettled — HTTP/2 multiplexing handles concurrency.
 *   - APNS_INVALID_REASONS set for token cleanup extraction.
 *   - Sandbox vs production controlled via APNS_PRODUCTION env var.
 *   - Initialized lazily in onModuleInit — startup does not fail on missing config.
 */

import { Injectable, Logger, OnModuleInit, Inject } from '@nestjs/common';
import { IPushProvider, IPushPayload, IPushResult }  from './push-provider.interface';
import { NOTIFICATION_MODULE_OPTIONS }               from '../../../../shared/constants/notification.constants';
import { NotificationModuleOptions }                 from '../../../../notification.module';

/** APNs error reasons that indicate a permanently invalid device token. */
const APNS_INVALID_REASONS = new Set([
  'Unregistered',
  'BadDeviceToken',
  'DeviceTokenNotForTopic',
  'MissingDeviceToken',
  'TopicDisallowed',
]);

// ─── Minimal @parse/node-apn surface ─────────────────────────────────────────

interface ApnNotification {
  alert:   { title: string; body: string };
  badge:   number;
  topic:   string;
  payload: Record<string, unknown>;
  sound?:  string;
}

interface ApnFailedResponse {
  device:     string;
  response?:  { reason?: string; statusCode?: number };
  error?:     Error;
}

interface ApnBatchResponse {
  sent:   unknown[];
  failed: ApnFailedResponse[];
}

interface ApnProvider {
  send(
    notification: ApnNotification,
    token:        string,
  ): Promise<ApnBatchResponse>;

  shutdown(): void;
}

// ─── Provider ─────────────────────────────────────────────────────────────────

@Injectable()
export class ApnsProvider implements IPushProvider, OnModuleInit {
  readonly providerName = 'APNs';
  private readonly logger = new Logger(ApnsProvider.name);
  private provider: ApnProvider | null = null;
  private bundleId = '';

  constructor(
    @Inject(NOTIFICATION_MODULE_OPTIONS)
    private readonly options: NotificationModuleOptions,
  ) {}

  async onModuleInit(): Promise<void> {
    const cfg      = this.options.apns !== false ? this.options.apns : null;
    const key      = cfg?.key      ?? process.env['APNS_KEY'];
    const keyId    = cfg?.keyId    ?? process.env['APNS_KEY_ID'];
    const teamId   = cfg?.teamId   ?? process.env['APNS_TEAM_ID'];
    const bundleId = cfg?.bundleId ?? process.env['APNS_BUNDLE_ID'];

    if (!key || !keyId || !teamId || !bundleId) {
      this.logger.warn(
        'APNs not configured — iOS push disabled. ' +
        'Set APNS_KEY, APNS_KEY_ID, APNS_TEAM_ID, APNS_BUNDLE_ID env vars ' +
        'or pass apns.{} in module options.',
      );
      return;
    }

    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const apn = require('@parse/node-apn') as {
        Provider: new (opts: object) => ApnProvider;
      };

      this.provider = new apn.Provider({
        token:      { key, keyId, teamId },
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

    // Build the APNs notification object
    const apnModule = require('@parse/node-apn') as {  // eslint-disable-line @typescript-eslint/no-require-imports
      Notification: new () => ApnNotification;
    };

    const notification       = new apnModule.Notification();
    notification.alert       = { title: payload.title, body: payload.body };
    notification.badge       = payload.badge ?? 1;
    notification.topic       = this.bundleId;
    notification.payload     = payload.data ? { ...payload.data } : {};
    if (payload.clickAction) {
      notification.payload['url'] = payload.clickAction;
    }

    // HTTP/2 multiplexing: send to all tokens in parallel
    const results = await Promise.allSettled(
      tokens.map((token) => this.provider!.send(notification, token)),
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
          } else if (f.error) {
            this.logger.warn(
              `APNs send error for token ${f.device}: ${f.error.message}`,
            );
          }
        });
      } else {
        failureCount++;
        this.logger.warn(
          `APNs Promise rejected for token ${tokens[i]}: ${String(result.reason)}`,
        );
      }
    });

    this.logger.debug(
      `APNs: sent=${successCount} failed=${failureCount} invalid=${invalidTokens.length}`,
    );
    return { successCount, failureCount, invalidTokens };
  }
}
