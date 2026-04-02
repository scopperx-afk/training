/**
 * noop-push.provider.ts
 *
 * Development / test fallback push provider.
 * Logs calls to the debug logger but never sends real push notifications.
 *
 * Auto-selected when:
 *   - FCM/APNs credentials are not configured.
 *   - options.fcm  === false in NotificationModuleOptions.
 *   - options.apns === false in NotificationModuleOptions.
 */

import { Injectable, Logger } from '@nestjs/common';
import { IPushProvider, IPushPayload, IPushResult } from './push-provider.interface';

@Injectable()
export class NoopPushProvider implements IPushProvider {
  readonly providerName = 'Noop';
  private readonly logger = new Logger(NoopPushProvider.name);

  async send(tokens: string[], payload: IPushPayload): Promise<IPushResult> {
    this.logger.debug(
      `[Noop] Would push to ${tokens.length} token(s): "${payload.title}" — ${payload.body}`,
    );
    // Simulate success so the rest of the pipeline is exercised in development
    return {
      successCount:  tokens.length,
      failureCount:  0,
      invalidTokens: [],
    };
  }
}
