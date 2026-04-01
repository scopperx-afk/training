import {
  Injectable, Inject, Optional,
  OnApplicationBootstrap, OnApplicationShutdown,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  IDistributedInvalidationAdapter,
  InvalidationPayload,
} from './cache.interface';
import { CacheAdapter }     from './cache.adapter';
import { CacheKey, CacheTag } from './cache.types';
import {
  CACHE_L1_ADAPTER,
  CACHE_LOGGER_TOKEN,
  CACHE_DISTRIBUTED_INVALIDATION_TOKEN,
} from './cache.constants';
import { isoNow } from './cache.utils';
import { CacheMetricsService } from './cache.metrics';


interface InvalidationEnvelope {
  podId:   string;
  payload: InvalidationPayload;
}

@Injectable()
export class CacheDistributedInvalidationService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger: ILogger | null;
  private readonly podId:  string = randomUUID();
  private isSubscribed = false;

  /** Max attempts to retry a failed broadcast before giving up. */
  private static readonly BROADCAST_MAX_RETRIES = 3;
  /** Base delay in ms for broadcast retry backoff. */
  private static readonly BROADCAST_RETRY_BASE_MS = 100;

  constructor(
    @Inject(CACHE_L1_ADAPTER)
    private readonly l1: CacheAdapter,

    @Optional()
    @Inject(CACHE_DISTRIBUTED_INVALIDATION_TOKEN)
    private readonly adapter: IDistributedInvalidationAdapter | null,

    @Optional()
    @Inject(CACHE_LOGGER_TOKEN)
    logger: ILogger | null = null,

    @Optional()
    private readonly metrics: CacheMetricsService | null = null,
  ) {
    this.logger = logger ? logger.child('CacheDistributedInvalidation') : null;
  }

  async onApplicationBootstrap(): Promise<void> {
    if (!this.adapter) {
      this.logger?.debug(
        'CacheDistributedInvalidationService: no adapter wired — cross-pod L1 sync disabled',
      );
      return;
    }

    await this.adapter.subscribeToInvalidations(
      (rawPayload) => void this.handleIncomingEnvelope(rawPayload),
    );

    this.isSubscribed = true;
    this.logger?.info('Cache distributed invalidation: subscribed', {
      podId:     this.podId,
      occurredAt: isoNow(),
    });
  }

  async onApplicationShutdown(): Promise<void> {
    this.isSubscribed = false;
  }

  // ─── Broadcast (outbound) ─────────────────────────────────────────────────

  broadcastKeyInvalidation(key: CacheKey): void {
    this.broadcast({ type: 'key', key });
  }

  broadcastTagInvalidation(tag: CacheTag): void {
    this.broadcast({ type: 'tag', tag });
  }

  broadcastPatternInvalidation(pattern: string): void {
    this.broadcast({ type: 'pattern', pattern });
  }

  broadcastClear(): void {
    this.broadcast({ type: 'clear' });
  }

  isEnabled(): boolean {
    return this.adapter !== null && this.isSubscribed;
  }

  // ─── Receive (inbound) ────────────────────────────────────────────────────

  private async handleIncomingEnvelope(rawPayload: InvalidationPayload): Promise<void> {
    const asAny = rawPayload as unknown;
    let envelope: InvalidationEnvelope | null = null;

    if (
      asAny !== null &&
      typeof asAny === 'object' &&
      'podId' in (asAny as object) &&
      'payload' in (asAny as object)
    ) {
      envelope = asAny as InvalidationEnvelope;
    }


    if (envelope && envelope.podId === this.podId) {
      return;
    }

    const payload = envelope ? envelope.payload : rawPayload;
    await this.handleIncomingInvalidation(payload);
  }

  private async handleIncomingInvalidation(payload: InvalidationPayload): Promise<void> {
    try {
      switch (payload.type) {
        case 'key':
          await this.l1.delete(payload.key);
          this.logger?.debug('L1 invalidated (key) from broadcast', { key: payload.key });
          break;

        case 'tag':
          await this.l1.deleteByTag(payload.tag);
          this.logger?.debug('L1 invalidated (tag) from broadcast', { tag: payload.tag });
          break;

        case 'pattern':
          await this.l1.deleteByPattern(payload.pattern);
          this.logger?.debug('L1 invalidated (pattern) from broadcast', { pattern: payload.pattern });
          break;

        case 'clear':
          await this.l1.clear();
          this.logger?.warn('L1 cleared from broadcast');
          break;
      }

      this.metrics?.recordDistributedBroadcast(`received:${payload.type}`);

    } catch (err) {
      this.logger?.error('Failed to apply incoming L1 invalidation', err, { payload });
      this.metrics?.recordError('distributed-invalidation-receive');
    }
  }

  // ─── Private helpers ──────────────────────────────────────────────────────


  private broadcast(payload: InvalidationPayload): void {
    if (!this.adapter) return;

    const envelope: InvalidationEnvelope = {
      podId:   this.podId,
      payload,
    };

    void this.broadcastWithRetry(envelope, payload, 0);
  }

  private async broadcastWithRetry(
    envelope: InvalidationEnvelope,
    payload:  InvalidationPayload,
    attempt:  number,
  ): Promise<void> {
    try {
      await this.adapter!.broadcastInvalidation(envelope as unknown as InvalidationPayload);
      this.metrics?.recordDistributedBroadcast(payload.type);
    } catch (err) {
      const maxRetries = CacheDistributedInvalidationService.BROADCAST_MAX_RETRIES;
      const nextAttempt = attempt + 1;

      if (nextAttempt < maxRetries) {
        const delayMs = CacheDistributedInvalidationService.BROADCAST_RETRY_BASE_MS
          * Math.pow(2, attempt);

        this.logger?.warn('Cache broadcast failed, retrying', {
          payload: payload.type,
          attempt: nextAttempt,
          maxRetries,
          delayMs,
          error:   String(err),
        });

        await new Promise((r) => setTimeout(r, delayMs));
        return this.broadcastWithRetry(envelope, payload, nextAttempt);
      }

      // All retries exhausted — log error and record metric
      this.logger?.error('Cache broadcast failed after retries — L1 caches may diverge', err, {
        payload:     payload.type,
        attempts:    maxRetries,
        occurredAt:  isoNow(),
      });
      this.metrics?.recordError('distributed-invalidation-broadcast');
    }
  }
}

interface ILogger {
  info(message: string,  metadata?: Record<string, unknown>): void;
  warn(message: string,  metadata?: Record<string, unknown>): void;
  error(message: string, error?: unknown, metadata?: Record<string, unknown>): void;
  debug(message: string, metadata?: Record<string, unknown>): void;
  child(context: string): ILogger;
}
