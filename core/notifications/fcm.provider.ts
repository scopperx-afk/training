/**
 * fcm.provider.ts
 *
 * Firebase Cloud Messaging push provider (HTTP v1 API).
 * Handles Android and web push tokens.
 *
 * Install: npm install firebase-admin
 * Config:  FIREBASE_SERVICE_ACCOUNT_JSON env var (base64-encoded JSON)
 *          OR pass { fcm: { serviceAccount: '...' } } in module options.
 *
 * Key design choices:
 *   - Tokens are chunked into 500-token batches (FCM hard limit).
 *   - sendEachForMulticast() returns per-token results — no all-or-nothing.
 *   - Invalid tokens extracted for async DB cleanup by PushChannel.
 *   - Fire-and-forget: never throws, logs errors instead.
 *   - Initialized lazily in onModuleInit — module startup does not fail
 *     if FCM credentials are missing; just logs a warning.
 */

import { Injectable, Logger, OnModuleInit, Inject } from '@nestjs/common';
import { IPushProvider, IPushPayload, IPushResult }  from './push-provider.interface';
import { NOTIFICATION_MODULE_OPTIONS }               from '../../../../shared/constants/notification.constants';
import { NotificationModuleOptions }                 from '../../../../notification.module';
import { chunk }                                     from '../../../../shared/utils/notification.util';

const FCM_BATCH_SIZE = 500;

// ─── Minimal firebase-admin types (avoid importing the full SDK at compile time) ──

interface FcmBatchResponse {
  successCount: number;
  failureCount: number;
  responses: Array<{
    success:     boolean;
    messageId?:  string;
    error?:      { code: string; message: string };
  }>;
}

interface FcmMessaging {
  sendEachForMulticast(msg: {
    tokens:        string[];
    notification:  { title: string; body: string; imageUrl?: string };
    data?:         Record<string, string>;
    android?:      object;
    apns?:         object;
    webpush?:      object;
  }): Promise<FcmBatchResponse>;
}

interface FirebaseAdmin {
  messaging(): FcmMessaging;
}

const FCM_INVALID_ERROR_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/mismatched-credential',
]);

@Injectable()
export class FcmProvider implements IPushProvider, OnModuleInit {
  readonly providerName = 'FCM';
  private readonly logger = new Logger(FcmProvider.name);
  private admin: FirebaseAdmin | null = null;

  constructor(
    @Inject(NOTIFICATION_MODULE_OPTIONS)
    private readonly options: NotificationModuleOptions,
  ) {}

  async onModuleInit(): Promise<void> {
    const sa =
      this.options.fcm !== false
        ? (this.options.fcm?.serviceAccount ?? process.env['FIREBASE_SERVICE_ACCOUNT_JSON'])
        : null;

    if (!sa) {
      this.logger.warn(
        'FCM not configured — Android/web push disabled. ' +
        'Set FIREBASE_SERVICE_ACCOUNT_JSON or pass fcm.serviceAccount in module options.',
      );
      return;
    }

    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const firebase = require('firebase-admin') as {
        apps:         unknown[];
        initializeApp(opts: object): void;
        credential:   { cert(sa: object): object };
        messaging():  FcmMessaging;
      };

      if (firebase.apps.length === 0) {
        const parsed = typeof sa === 'string'
          ? JSON.parse(Buffer.from(sa, 'base64').toString('utf8'))
          : sa;

        firebase.initializeApp({ credential: firebase.credential.cert(parsed) });
      }

      this.admin = { messaging: () => firebase.messaging() };
      this.logger.log('FCM provider initialized ✓');
    } catch (err) {
      this.logger.error(`FCM init failed: ${String(err)}`);
    }
  }

  async send(tokens: string[], payload: IPushPayload): Promise<IPushResult> {
    if (!this.admin || tokens.length === 0) {
      return { successCount: 0, failureCount: tokens.length, invalidTokens: [] };
    }

    const batches = chunk(tokens, FCM_BATCH_SIZE);
    let successCount = 0;
    let failureCount = 0;
    const invalidTokens: string[] = [];

    for (const batch of batches) {
      try {
        const response = await this.admin.messaging().sendEachForMulticast({
          tokens:       batch,
          notification: {
            title:    payload.title,
            body:     payload.body,
            imageUrl: payload.imageUrl,
          },
          data:    payload.data,
          android: payload.icon || payload.androidChannel
            ? {
                notification: {
                  icon:      payload.icon,
                  channelId: payload.androidChannel,
                },
              }
            : undefined,
          apns: payload.badge !== undefined
            ? { payload: { aps: { badge: payload.badge } } }
            : undefined,
          webpush: payload.clickAction
            ? { fcmOptions: { link: payload.clickAction } }
            : undefined,
        });

        successCount += response.successCount;
        failureCount += response.failureCount;

        response.responses.forEach((r, i) => {
          if (!r.success && r.error && FCM_INVALID_ERROR_CODES.has(r.error.code)) {
            invalidTokens.push(batch[i]);
          }
        });
      } catch (err) {
        this.logger.error(`FCM batch send failed (${batch.length} tokens): ${String(err)}`);
        failureCount += batch.length;
      }
    }

    this.logger.debug(
      `FCM: sent=${successCount} failed=${failureCount} invalid=${invalidTokens.length}`,
    );
    return { successCount, failureCount, invalidTokens };
  }
}
