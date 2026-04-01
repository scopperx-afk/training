import { Injectable, Inject, Optional } from '@nestjs/common';
import { randomUUID }        from 'crypto';
import { EventBusAdapter }   from './event-bus.adapter';
import { IBaseEvent }        from './events.interface';
import {
  EventName, EventHandler, EventSubscription,
  EventBusOptions, HandlerResult,
} from './events.types';
import { EVENTS_MODULE_OPTIONS, DEFAULT_MAX_LISTENERS } from './events.constants';
import {
  generateHandlerId, deserializeEvent, serializeEvent,
  toPublishedEvent, isoNow,
} from './events.utils';

export const REDIS_CLIENT = Symbol.for('REDIS_CLIENT');

// ─── Message envelope ─────────────────────────────────────────────────────────
interface RedisEventEnvelope {
  podId:   string;
  payload: string; // serialized IBaseEvent
}

// ─── Minimal Redis interface ──────────────────────────────────────────────────

interface RedisClient {
  publish(channel: string, message: string): Promise<number>;
  subscribe(...channels: string[]): Promise<void>;
  unsubscribe(...channels: string[]): Promise<void>;
  on(event: 'message', listener: (channel: string, message: string) => void): this;
  off(event: 'message', listener: (channel: string, message: string) => void): this;
  quit(): Promise<string>;
  duplicate(): RedisClient;
}

interface HandlerEntry<P> {
  handlerId: string;
  handler:   EventHandler<P>;
  once:      boolean;
}

@Injectable()
export class RedisEventBusAdapter extends EventBusAdapter {
  private readonly options:    EventBusOptions;
  private readonly publisher:  RedisClient;
  private readonly subscriber: RedisClient;

  private readonly registry           = new Map<EventName, HandlerEntry<unknown>[]>();
  private readonly subscribedChannels = new Set<EventName>();
  private readonly messageHandler:    (channel: string, message: string) => void;
  private readonly podId: string = randomUUID();

  constructor(
    @Inject(REDIS_CLIENT) redisClient: RedisClient,

    @Optional()
    @Inject(EVENTS_MODULE_OPTIONS)
    options: EventBusOptions = {},
  ) {
    super();
    this.options    = { safeHandlers: true, maxListeners: DEFAULT_MAX_LISTENERS, ...options };
    this.publisher  = redisClient;
    this.subscriber = redisClient.duplicate();

    this.messageHandler = (channel: string, message: string) => {
      this.dispatchFromRedis(channel as EventName, message);
    };

    this.subscriber.on('message', this.messageHandler);
  }

  // ─── Publish ──────────────────────────────────────────────────────────────

  async publish<P>(event: IBaseEvent<P>): Promise<void> {
    const envelope: RedisEventEnvelope = {
      podId:   this.podId,
      payload: serializeEvent(event),
    };
    await this.publisher.publish(event.eventName, JSON.stringify(envelope));
  }

  async publishMany<P>(events: IBaseEvent<P>[]): Promise<void> {
    for (const event of events) await this.publish(event);
  }
  async publishAsync<P>(event: IBaseEvent<P>): Promise<HandlerResult[]> {
    const published = toPublishedEvent(event);
    const entries   = [...(this.registry.get(event.eventName) ?? [])];

    // ── Invoke local handlers ─────────────────────────────────────────────
    const localResults: HandlerResult[] = await Promise.all(
      entries.map(async (entry): Promise<HandlerResult> => {
        try {
          await entry.handler(published);
          return { status: 'fulfilled', value: undefined, handlerId: entry.handlerId };
        } catch (err) {
          if (this.options.safeHandlers === false) {
            // H3 FIX: throw immediately — skip Redis publish below
            throw err;
          }
          this.reportError(entry.handlerId, event as IBaseEvent<unknown>, err);
          return { status: 'rejected', reason: err, handlerId: entry.handlerId };
        }
      }),
    );

    // ── Clean up once handlers ────────────────────────────────────────────
    for (const entry of entries.filter((e) => e.once)) {
      this.removeHandlerEntry(event.eventName, entry.handlerId);
    }

    const envelope: RedisEventEnvelope = {
      podId:   this.podId,
      payload: serializeEvent(event),
    };
    this.publisher
      .publish(event.eventName, JSON.stringify(envelope))
      .catch((err: unknown) => {
        process.stderr.write(
          `[RedisAdapter] publish error on ${event.eventName}: ${String(err)}\n`,
        );
      });

    return localResults;
  }

  subscribe<P>(eventName: EventName, handler: EventHandler<P>): EventSubscription {
    const handlerId = generateHandlerId();
    this.addHandlerSync(eventName, {
      handlerId,
      handler: handler as EventHandler<unknown>,
      once: false,
    });
    return this.buildSubscription(eventName, handlerId, handler as EventHandler<unknown>);
  }

  unsubscribe<P>(eventName: EventName, handler: EventHandler<P>): void {
    const entries = this.registry.get(eventName) ?? [];
    const idx     = entries.findIndex((e) => e.handler === handler);
    if (idx === -1) return;
    entries.splice(idx, 1);
    if (entries.length === 0) {
      this.registry.delete(eventName);
      this.subscribedChannels.delete(eventName);
      this.subscriber.unsubscribe(eventName).catch(() => {});
    }
  }

  once<P>(eventName: EventName, handler: EventHandler<P>): EventSubscription {
    const handlerId = generateHandlerId();
    this.addHandlerSync(eventName, {
      handlerId,
      handler: handler as EventHandler<unknown>,
      once: true,
    });
    return this.buildSubscription(eventName, handlerId, handler as EventHandler<unknown>);
  }

  removeAllListeners(eventName?: EventName): void {
    if (eventName) {
      this.registry.delete(eventName);
      this.subscribedChannels.delete(eventName);
      this.subscriber.unsubscribe(eventName).catch(() => {});
    } else {
      const channels = [...this.subscribedChannels];
      this.registry.clear();
      this.subscribedChannels.clear();
      if (channels.length > 0) this.subscriber.unsubscribe(...channels).catch(() => {});
    }
  }

  listenerCount(eventName: EventName): number {
    return this.registry.get(eventName)?.length ?? 0;
  }

  async onDestroy(): Promise<void> {
    this.subscriber.off('message', this.messageHandler);
    this.removeAllListeners();
    await this.subscriber.quit();
  }

  // ─── Private ─────────────────────────────────────────────────────────────

  private addHandlerSync(eventName: EventName, entry: HandlerEntry<unknown>): void {
    const existing = this.registry.get(eventName) ?? [];
    existing.push(entry);
    this.registry.set(eventName, existing);

    if (!this.subscribedChannels.has(eventName)) {
      this.subscribedChannels.add(eventName);
      this.subscriber.subscribe(eventName).catch((err: unknown) => {
        this.subscribedChannels.delete(eventName);
        process.stderr.write(`[RedisAdapter] subscribe error on ${eventName}: ${String(err)}\n`);
      });
    }
  }

  private removeHandlerEntry(eventName: EventName, handlerId: string): void {
    const entries = this.registry.get(eventName) ?? [];
    const cleaned = entries.filter((e) => e.handlerId !== handlerId);
    if (cleaned.length === 0) {
      this.registry.delete(eventName);
      this.subscribedChannels.delete(eventName);
      this.subscriber.unsubscribe(eventName).catch(() => {});
    } else {
      this.registry.set(eventName, cleaned);
    }
  }

  private dispatchFromRedis(eventName: EventName, rawMessage: string): void {
    const entries = this.registry.get(eventName);
    if (!entries || entries.length === 0) return;

    let envelope: RedisEventEnvelope;
    try {
      envelope = JSON.parse(rawMessage) as RedisEventEnvelope;
    } catch {
      process.stderr.write(
        `[RedisAdapter] Failed to parse envelope on ${eventName}: ${rawMessage.slice(0, 200)}\n`,
      );
      return;
    }

    if (envelope.podId === this.podId) return;

    let event: IBaseEvent<unknown>;
    try {
      event = deserializeEvent(envelope.payload);
    } catch (err) {
      process.stderr.write(
        `[RedisAdapter] Failed to deserialize on ${eventName}: ${String(err)}\n`,
      );
      return;
    }

    const published = toPublishedEvent(event);

    for (const entry of [...entries]) {
      if (this.options.safeHandlers !== false) {
        try {
          const result = entry.handler(published);
          if (result instanceof Promise) {
            result.catch((err: unknown) => this.reportError(entry.handlerId, event, err));
          }
        } catch (err) {
          this.reportError(entry.handlerId, event, err);
        }
      } else {
        entry.handler(published);
      }

      if (entry.once) this.removeHandlerEntry(eventName, entry.handlerId);
    }
  }

  private reportError(handlerId: string, event: IBaseEvent<unknown>, error: unknown): void {
    this.options.onHandlerError?.({
      handlerId,
      eventName:  event.eventName,
      eventId:    event.eventId,
      error,
      occurredAt: isoNow(),
    });
  }

  private buildSubscription<P>(
    eventName:  EventName,
    handlerId:  string,
    handler:    EventHandler<P>,
  ): EventSubscription {
    return {
      eventName,
      handlerId,
      unsubscribe: () => this.unsubscribe(eventName, handler),
    };
  }
}
