import { Injectable, Inject, Optional } from '@nestjs/common';
import EventEmitter from 'events';
import { EventBusAdapter }  from './event-bus.adapter';
import { IBaseEvent }       from './events.interface';
import {
  EventName, EventHandler, EventSubscription,
  EventBusOptions, HandlerResult,
} from './events.types';
import { EVENTS_MODULE_OPTIONS, DEFAULT_MAX_LISTENERS } from './events.constants';
import { generateHandlerId, isoNow, toPublishedEvent } from './events.utils';

// ─── Wildcard detection and matching ─────────────────────────────────────────

/**
 * isWildcardPattern(eventName)
 *
 * Returns true if the event name contains any wildcard characters.
 * Wildcard subscriptions are routed to wildcardRegistry, not registry.
 */
function isWildcardPattern(eventName: string): boolean {
  return eventName.includes('*') || eventName.includes('?');
}

const regexCache = new Map<string, RegExp>();

function wildcardToRegex(pattern: string): RegExp {
  const cached = regexCache.get(pattern);
  if (cached) return cached;

  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g,  '\x00DOUBLE\x00')
    .replace(/\*/g,    '[^.]*')
    .replace(/\?/g,    '[^.]')
    .replace(/\x00DOUBLE\x00/g, '.*');

  const re = new RegExp(`^${escaped}$`);
  regexCache.set(pattern, re);
  return re;
}

/**
 * matchesWildcard(eventName, pattern)
 *
 * Returns true if `eventName` matches the wildcard `pattern`.
 */
function matchesWildcard(eventName: EventName, pattern: EventName): boolean {
  try {
    return wildcardToRegex(pattern).test(eventName);
  } catch {
    return false;
  }
}

// ─── Internal handler wrapper ─────────────────────────────────────────────────

interface HandlerEntry<P> {
  handlerId: string;
  handler:   EventHandler<P>;
  wrapped:   (...args: unknown[]) => void;
  once:      boolean;
}

// ─── Adapter ──────────────────────────────────────────────────────────────────

@Injectable()
export class InMemoryEventBusAdapter extends EventBusAdapter {
  private readonly emitter: EventEmitter;
  private readonly options: EventBusOptions;

  private readonly registry = new Map<EventName, HandlerEntry<unknown>[]>();

  private readonly wildcardRegistry = new Map<EventName, HandlerEntry<unknown>[]>();

  constructor(
    @Optional()
    @Inject(EVENTS_MODULE_OPTIONS)
    options: EventBusOptions = {},
  ) {
    super();
    this.options = options;
    this.emitter = new EventEmitter();
    this.emitter.setMaxListeners(options.maxListeners ?? DEFAULT_MAX_LISTENERS);
  }

  // ─── EventBusAdapter implementation ─────────────────────────────────────────

  publish<P>(event: IBaseEvent<P>): void {
    const published = toPublishedEvent(event);
    this.emitter.emit(event.eventName, published);
    // E-L1: Also emit to wildcard subscribers
    this.emitToWildcardHandlers(event.eventName, published as IBaseEvent<P>);
  }

  publishMany<P>(events: IBaseEvent<P>[]): void {
    for (const event of events) {
      this.publish(event);
    }
  }

  async publishAsync<P>(event: IBaseEvent<P>): Promise<HandlerResult[]> {
    const published = toPublishedEvent(event);

    // ── Exact-match handlers ──────────────────────────────────────────────────
    const exactEntries = [...(this.registry.get(event.eventName) ?? [])];

    // ── E-L1: Wildcard-match handlers ─────────────────────────────────────────
    const wildcardEntries = this.collectWildcardMatches(event.eventName);

    const allEntries = [...exactEntries, ...wildcardEntries];

    const results: HandlerResult[] = await Promise.all(
      allEntries.map(async (entry): Promise<HandlerResult> => {
        try {
          await this.invokeHandler(entry, published as IBaseEvent<P>);
          return { status: 'fulfilled', value: undefined, handlerId: entry.handlerId };
        } catch (err) {
          return { status: 'rejected', reason: err, handlerId: entry.handlerId };
        }
      }),
    );

    // ── Once handler cleanup (exact) ──────────────────────────────────────────
    const onceExact = exactEntries.filter((e) => e.once);
    for (const entry of onceExact) {
      this.emitter.removeListener(event.eventName, entry.wrapped);
    }
    const stillActiveExact = exactEntries.filter((e) => !e.once);
    if (stillActiveExact.length !== exactEntries.length) {
      if (stillActiveExact.length === 0) {
        this.registry.delete(event.eventName);
      } else {
        this.registry.set(event.eventName, stillActiveExact);
      }
    }

    // ── Once handler cleanup (wildcard) ───────────────────────────────────────
    for (const entry of wildcardEntries.filter((e) => e.once)) {
      this.removeWildcardEntryById(entry.handlerId);
    }

    // Report errors / rethrow
    for (const result of results) {
      if (result.status === 'rejected') {
        if (this.options.safeHandlers === false) {
          throw result.reason;
        }
        this.reportHandlerError(result.handlerId, event as IBaseEvent<unknown>, result.reason);
      }
    }

    return results;
  }

  subscribe<P>(eventName: EventName, handler: EventHandler<P>): EventSubscription {
    const handlerId = generateHandlerId();

    if (isWildcardPattern(eventName)) {
      // E-L1: Route wildcard subscriptions to the wildcard registry.
      // No EventEmitter registration needed — wildcards are matched on publish.
      const wrappedNoOp = () => {};
      this.registerWildcardEntry(eventName, {
        handlerId,
        handler: handler as EventHandler<unknown>,
        wrapped: wrappedNoOp,
        once:    false,
      });
    } else {
      const wrapped = this.buildWrappedHandler(handlerId, handler as EventHandler<unknown>);
      this.registerEntry(eventName, {
        handlerId,
        handler: handler as EventHandler<unknown>,
        wrapped,
        once:    false,
      });
      this.emitter.on(eventName, wrapped);
    }

    return this.buildSubscription(eventName, handlerId, handler as EventHandler<unknown>);
  }

  unsubscribe<P>(eventName: EventName, handler: EventHandler<P>): void {
    if (isWildcardPattern(eventName)) {
      // E-L1: Remove from wildcard registry
      const entries = this.wildcardRegistry.get(eventName) ?? [];
      const idx     = entries.findIndex((e) => e.handler === handler);
      if (idx === -1) return;
      entries.splice(idx, 1);
      if (entries.length === 0) {
        this.wildcardRegistry.delete(eventName);
      }
      return;
    }

    const entries = this.registry.get(eventName) ?? [];
    const idx     = entries.findIndex((e) => e.handler === handler);
    if (idx === -1) return;
    const [entry] = entries.splice(idx, 1);
    this.emitter.removeListener(eventName, entry.wrapped);
    if (entries.length === 0) {
      this.registry.delete(eventName);
    }
  }

  once<P>(eventName: EventName, handler: EventHandler<P>): EventSubscription {
    const handlerId = generateHandlerId();

    if (isWildcardPattern(eventName)) {
      // E-L1: once() for wildcard patterns — auto-remove on first match
      const wrappedNoOp = () => {};
      this.registerWildcardEntry(eventName, {
        handlerId,
        handler: handler as EventHandler<unknown>,
        wrapped: wrappedNoOp,
        once:    true,
      });
    } else {
      const wrapped = this.buildWrappedHandler(handlerId, handler as EventHandler<unknown>, () => {
        const entries = this.registry.get(eventName) ?? [];
        const cleaned = entries.filter((e) => e.handlerId !== handlerId);
        if (cleaned.length === 0) {
          this.registry.delete(eventName);
        } else {
          this.registry.set(eventName, cleaned);
        }
      });

      this.registerEntry(eventName, {
        handlerId,
        handler: handler as EventHandler<unknown>,
        wrapped,
        once:    true,
      });
      this.emitter.once(eventName, wrapped);
    }

    return this.buildSubscription(eventName, handlerId, handler as EventHandler<unknown>);
  }

  removeAllListeners(eventName?: EventName): void {
    if (eventName) {
      if (isWildcardPattern(eventName)) {
        this.wildcardRegistry.delete(eventName);
      } else {
        this.emitter.removeAllListeners(eventName);
        this.registry.delete(eventName);
      }
    } else {
      this.emitter.removeAllListeners();
      this.registry.clear();
      this.wildcardRegistry.clear(); // E-L1: also clear wildcard subscriptions
    }
  }

  listenerCount(eventName: EventName): number {
    const exactCount    = this.emitter.listenerCount(eventName);
    const wildcardCount = this.collectWildcardMatches(eventName).length;
    return exactCount + wildcardCount;
  }

  // ─── Lifecycle ───────────────────────────────────────────────────────────────

  onInit(): void {}

  onDestroy(): void {
    this.removeAllListeners();
    regexCache.clear();
  }

  // ─── Diagnostics ─────────────────────────────────────────────────────────────

  getRegistrySnapshot(): ReadonlyMap<EventName, ReadonlyArray<{ handlerId: string; once: boolean }>> {
    const snapshot = new Map<EventName, ReadonlyArray<{ handlerId: string; once: boolean }>>();
    for (const [name, entries] of this.registry.entries()) {
      snapshot.set(name, entries.map(({ handlerId, once }) => ({ handlerId, once })));
    }
    return snapshot;
  }

  getWildcardRegistrySnapshot(): ReadonlyMap<EventName, ReadonlyArray<{ handlerId: string; once: boolean }>> {
    const snapshot = new Map<EventName, ReadonlyArray<{ handlerId: string; once: boolean }>>();
    for (const [pattern, entries] of this.wildcardRegistry.entries()) {
      snapshot.set(pattern, entries.map(({ handlerId, once }) => ({ handlerId, once })));
    }
    return snapshot;
  }

  private collectWildcardMatches(eventName: EventName): HandlerEntry<unknown>[] {
    const matched: HandlerEntry<unknown>[] = [];
    for (const [pattern, entries] of this.wildcardRegistry.entries()) {
      if (matchesWildcard(eventName, pattern)) {
        matched.push(...entries);
      }
    }
    return matched;
  }

  private emitToWildcardHandlers<P>(eventName: EventName, event: IBaseEvent<P>): void {
    for (const [pattern, entries] of this.wildcardRegistry.entries()) {
      if (!matchesWildcard(eventName, pattern)) continue;
      for (const entry of [...entries]) {
        try {
          entry.wrapped(event);
        } catch { /* safe mode handles errors */ }
        if (entry.once) {
          this.removeWildcardEntryById(entry.handlerId);
        }
      }
    }
  }

  private registerWildcardEntry(eventName: EventName, entry: HandlerEntry<unknown>): void {
    const current = this.wildcardRegistry.get(eventName) ?? [];
    current.push(entry);
    this.wildcardRegistry.set(eventName, current);
  }

  private removeWildcardEntryById(handlerId: string): void {
    for (const [pattern, entries] of this.wildcardRegistry.entries()) {
      const cleaned = entries.filter((e) => e.handlerId !== handlerId);
      if (cleaned.length !== entries.length) {
        if (cleaned.length === 0) {
          this.wildcardRegistry.delete(pattern);
        } else {
          this.wildcardRegistry.set(pattern, cleaned);
        }
        return;
      }
    }
  }

  // ─── Private helpers ──────────────────────────────────────────────────────────

  private buildWrappedHandler<P>(
    handlerId: string,
    handler:   EventHandler<P>,
    onAfter?:  () => void,
  ): (...args: unknown[]) => void {
    return (...args: unknown[]) => {
      const event = args[0] as IBaseEvent<P>;

      if (this.options.safeHandlers !== false) {
        try {
          const result = handler(event as Parameters<typeof handler>[0]);
          if (result instanceof Promise) {
            result.catch((err: unknown) => {
              this.reportHandlerError(handlerId, event as IBaseEvent<unknown>, err);
            });
          }
        } catch (err) {
          this.reportHandlerError(handlerId, event as IBaseEvent<unknown>, err);
        }
      } else {
        handler(event as Parameters<typeof handler>[0]);
      }

      onAfter?.();
    };
  }

  private async invokeHandler<P>(
    entry: HandlerEntry<unknown>,
    event: IBaseEvent<P>,
  ): Promise<void> {
    await entry.handler(event as Parameters<typeof entry.handler>[0]);
  }

  private reportHandlerError(
    handlerId: string,
    event:     IBaseEvent<unknown>,
    error:     unknown,
  ): void {
    this.options.onHandlerError?.({
      handlerId,
      eventName:  event.eventName,
      eventId:    event.eventId,
      error,
      occurredAt: isoNow(),
    });
  }

  private registerEntry(eventName: EventName, entry: HandlerEntry<unknown>): void {
    const current = this.registry.get(eventName) ?? [];
    current.push(entry);
    this.registry.set(eventName, current);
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
