/**
 * fcm.provider.ts
 *
 * Firebase Cloud Messaging push provider.
 * Uses FCM HTTP v1 API with service account JWT auth.
 *
 * Install: npm install firebase-admin
 * Config: set FIREBASE_SERVICE_ACCOUNT_JSON env var (base64-encoded JSON).
 *
 * Key design choices:
 *   - Chunks tokens into 500-token batches (FCM hard limit).
 *   - Uses sendEachForMulticast() — returns per-token success/failure.
 *   - Extracts invalid tokens from failure responses for cleanup.
 *   - Fire-and-forget delivery — never throws, logs errors instead.
 */

import { Injectable, Logger, OnModuleInit, Inject } from '@nestjs/common';
import { IPushProvider, IPushPayload, IPushResult }  from './push-provider.interface';
import { NOTIFICATION_MODULE_OPTIONS }               from '../../../../shared/constants/notification.constants';
import { NotificationModuleOptions }                 from '../../../../notification.module';
import { chunk }                                     from '../../../../shared/utils/notification.util';

const FCM_BATCH_SIZE = 500;

// ─── Minimal firebase-admin surface ──────────────────────────────────────────
// Defined locally — firebase-admin is a runtime dep, not compile-time.

interface FcmMessage {
  token:        string;
  notification: { title: string; body: string; imageUrl?: string };
  android?:     { notification?: { icon?: string; channelId?: string } };
  apns?:        { payload?: { aps?: { badge?: number } } };
  data?:        Record<string, string>;
  webpush?:     { fcmOptions?: { link?: string } };
}

interface FcmBatchResponse {
  successCount: number;
  failureCount: number;
  responses: Array<{
    success: boolean;
    messageId?: string;
    error?: { code: string; message: string };
  }>;
}

interface FcmAdmin {
  messaging(): {
    sendEachForMulticast(msg: { tokens: string[]; notification: object; data?: object; android?: object; apns?: object }): Promise<FcmBatchResponse>;
  };
}

@Injectable()
export class FcmProvider implements IPushProvider, OnModuleInit {
  readonly providerName = 'FCM';
  private readonly logger = new Logger(FcmProvider.name);
  private admin: FcmAdmin | null = null;

  constructor(
    @Inject(NOTIFICATION_MODULE_OPTIONS)
    private readonly options: NotificationModuleOptions,
  ) {}

  async onModuleInit(): Promise<void> {
    const sa = this.options.fcm?.serviceAccount
      ?? process.env['FIREBASE_SERVICE_ACCOUNT_JSON'];

    if (!sa) {
      this.logger.warn('FCM not configured — push notifications disabled. Set FIREBASE_SERVICE_ACCOUNT_JSON.');
      return;
    }

    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const firebase = require('firebase-admin') as {
        apps: unknown[];
        initializeApp(opts: object): void;
        credential: { cert(sa: object): object };
        messaging(): FcmAdmin['messaging'];
      };

      if (firebase.apps.length === 0) {
        const parsed = typeof sa === 'string'
          ? JSON.parse(Buffer.from(sa, 'base64').toString('utf8'))
          : sa;

        firebase.initializeApp({ credential: firebase.credential.cert(parsed) });
      }

      this.admin = { messaging: () => firebase.messaging() } as unknown as FcmAdmin;
      this.logger.log('FCM provider initialized ✓');
    } catch (err) {
      this.logger.error(`FCM init failed: ${String(err)}`);
    }
  }

  async send(tokens: string[], payload: IPushPayload): Promise<IPushResult> {
    if (!this.admin || tokens.length === 0) {
      return { successCount: 0, failureCount: tokens.length, invalidTokens: [] };
    }

    const batches  = chunk(tokens, FCM_BATCH_SIZE);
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
          android: payload.icon || payload.androidChannel ? {
            notification: {
              icon:      payload.icon,
              channelId: payload.androidChannel,
            },
          } : undefined,
          apns: payload.badge !== undefined ? {
            payload: { aps: { badge: payload.badge } },
          } : undefined,
        });

        successCount += response.successCount;
        failureCount += response.failureCount;

        // Extract invalid tokens for DB cleanup
        response.responses.forEach((r, i) => {
          if (!r.success && r.error) {
            const code = r.error.code;
            if (
              code === 'messaging/registration-token-not-registered' ||
              code === 'messaging/invalid-registration-token'
            ) {
              invalidTokens.push(batch[i]);
            }
          }
        });
      } catch (err) {
        this.logger.error(`FCM batch send failed: ${String(err)}`);
        failureCount += batch.length;
      }
    }

    this.logger.debug(`FCM: sent=${successCount} failed=${failureCount} invalid=${invalidTokens.length}`);
    return { successCount, failureCount, invalidTokens };
  }
}
