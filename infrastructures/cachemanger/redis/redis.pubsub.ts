import { Injectable, Inject, Optional, OnApplicationShutdown } from '@nestjs/common';
import { RedisAdapter }       from './adapters/redis.adapter';
import { REDIS_LOGGER_TOKEN } from './redis.tokens';
import { IRedisLogger }       from './redis.interface';
import { PubSubSubscription } from './redis.types';
import { isoNow }             from './redis.utils';

export interface PubSubMessage<P = unknown> {
  publishedAt:     string;
  payload:         P;
  correlationId?:  string;
  requestId?:      string;
}

export interface PublishOptions {
  correlationId?: string;
  requestId?:     string;
}

export type TypedPubSubHandler<P = unknown> = (message: PubSubMessage<P>) => void | Promise<void>;

@Injectable()
export class RedisPubSubService implements OnApplicationShutdown {
  private readonly logger: IRedisLogger | null;

  /** channel → Map<handlerId, handler> */
  private readonly typedHandlers   = new Map<string, Map<string, TypedPubSubHandler>>();
  /** channel → single IRedisAdapter subscription handle */
  private readonly adapterSubs     = new Map<string, PubSubSubscription>();

  constructor(
    private readonly adapter: RedisAdapter,

    @Optional() @Inject(REDIS_LOGGER_TOKEN)
    logger: IRedisLogger | null = null,
  ) {
    this.logger = logger ? logger.child('RedisPubSubService') : null;
  }

  async onApplicationShutdown(): Promise<void> {
    for (const [channel, sub] of this.adapterSubs.entries()) {
      await sub.unsubscribe().catch((e) => this.logger?.error('Unsubscribe failed on shutdown', e, { channel }));
    }
    this.adapterSubs.clear();
    this.typedHandlers.clear();
  }

  // ─── Publish ──────────────────────────────────────────────────────────────

  async publish<P>(channel: string, payload: P, options?: PublishOptions): Promise<number> {
    const envelope: PubSubMessage<P> = {
      publishedAt:    isoNow(),
      payload,
      correlationId:  options?.correlationId,
      requestId:      options?.requestId,
    };
    const count = await this.adapter.publish(channel, JSON.stringify(envelope));
    this.logger?.debug('Published to channel', { channel, subscribers: count });
    return count;
  }

  // ─── Subscribe ────────────────────────────────────────────────────────────

  async subscribe<P>(channel: string, handler: TypedPubSubHandler<P>): Promise<PubSubSubscription> {
    const handlerId = `${channel}:${Date.now()}:${Math.random().toString(36).slice(2)}`;

    if (!this.typedHandlers.has(channel)) {
      this.typedHandlers.set(channel, new Map());
    }
    this.typedHandlers.get(channel)!.set(handlerId, handler as TypedPubSubHandler);

    // Only subscribe at the adapter level if not already subscribed for this channel.
    // IoRedisAdapter.subscribe() also de-duplicates at its level, but we avoid
    // unnecessary calls entirely.
    if (!this.adapterSubs.has(channel)) {
      const sub = await this.adapter.subscribe(channel, (_ch, message) => {
        this.dispatch(channel, message);
      });
      this.adapterSubs.set(channel, sub);
      this.logger?.debug('Subscribed to channel', { channel });
    }

    return {
      channel,
      unsubscribe: async () => { await this.removeHandler(channel, handlerId); },
    };
  }

  // ─── Diagnostics ──────────────────────────────────────────────────────────

  listSubscriptions(): Array<{ channel: string; handlerCount: number }> {
    return [...this.typedHandlers.entries()].map(([ch, m]) => ({ channel: ch, handlerCount: m.size }));
  }

  // ─── Private ──────────────────────────────────────────────────────────────

  private dispatch(channel: string, message: unknown): void {
    const handlers = this.typedHandlers.get(channel);
    if (!handlers || handlers.size === 0) return;

    let envelope: PubSubMessage;
    if (typeof message === 'object' && message !== null && 'payload' in (message as object)) {
      envelope = message as PubSubMessage;
    } else {
      envelope = { publishedAt: isoNow(), payload: message };
    }

    for (const handler of handlers.values()) {
      void Promise.resolve()
        .then(() => handler(envelope))
        .catch((e) => this.logger?.error('Pub/Sub handler threw', e, { channel }));
    }
  }

  private async removeHandler(channel: string, handlerId: string): Promise<void> {
    const handlers = this.typedHandlers.get(channel);
    if (!handlers) return;
    handlers.delete(handlerId);

    if (handlers.size === 0) {
      this.typedHandlers.delete(channel);
      const sub = this.adapterSubs.get(channel);
      if (sub) {
        await sub.unsubscribe().catch((e) => this.logger?.error('Unsubscribe failed', e, { channel }));
        this.adapterSubs.delete(channel);
      }
    }
  }
}
