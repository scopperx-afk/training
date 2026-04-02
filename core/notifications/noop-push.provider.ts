/**
 * noop-push.provider.ts
 *
 * Development and test fallback — logs to console, never sends real push.
 * Auto-registered when FCM/APNs are not configured.
 */

import { Injectable, Logger } from '@nestjs/common';
import { IPushProvider, IPushPayload, IPushResult } from './push-provider.interface';

@Injectable()
export class NoopPushProvider implements IPushProvider {
  readonly providerName = 'Noop';
  private readonly logger = new Logger(NoopPushProvider.name);

  async send(tokens: string[], payload: IPushPayload): Promise<IPushResult> {
    this.logger.debug(
      `[Noop] Would send to ${tokens.length} token(s): "${payload.title}" — ${payload.body}`,
    );
    return { successCount: tokens.length, failureCount: 0, invalidTokens: [] };
  }
}
