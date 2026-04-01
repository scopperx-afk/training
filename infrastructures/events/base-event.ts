import { randomUUID } from 'crypto';
import { IBaseEvent, IBaseEventInit } from './events.interface';
import { EventName, EventMetadata } from './events.types';
import { DEFAULT_EVENT_VERSION } from './events.constants';

export class BaseEvent<P = unknown, M extends EventMetadata = EventMetadata>
  implements IBaseEvent<P, M>
{
  readonly eventId:       string;
  readonly eventName:     EventName;
  readonly occurredAt:    string;
  readonly source:        string;
  readonly version:       number;
  readonly payload:       P;
  readonly correlationId?: string;
  readonly requestId?:    string;
  readonly actorId?:      string;
  readonly metadata?:     M;

  constructor(init: IBaseEventInit<P, M>) {
    this.eventId       = init.eventId   ?? randomUUID();
    this.occurredAt    = init.occurredAt ?? new Date().toISOString();
    this.eventName     = init.eventName;
    this.source        = init.source;
    this.version       = init.version   ?? DEFAULT_EVENT_VERSION;
    this.payload       = init.payload;
    this.correlationId = init.correlationId;
    this.requestId     = init.requestId;
    this.actorId       = init.actorId;
    this.metadata      = init.metadata;

    // Freeze the instance so handlers cannot mutate shared event objects.
    // Use Object.freeze shallowly — deep freeze would be too expensive at scale.
    Object.freeze(this);
  }

  /**
   * Returns a plain serializable object — safe for JSON.stringify,
   * database persistence (outbox), and queue message bodies.
   */
  toJSON(): IBaseEvent<P, M> {
    return {
      eventId:       this.eventId,
      eventName:     this.eventName,
      occurredAt:    this.occurredAt,
      source:        this.source,
      version:       this.version,
      payload:       this.payload,
      correlationId: this.correlationId,
      requestId:     this.requestId,
      actorId:       this.actorId,
      metadata:      this.metadata,
    };
  }

  withContext(
    ctx: Partial<Pick<IBaseEventInit<P, M>, 'correlationId' | 'requestId' | 'actorId' | 'metadata'>>,
  ): this {
    return new BaseEvent<P, M>({
      eventId:       this.eventId,       // preserve — same logical event
      occurredAt:    this.occurredAt,    // preserve
      eventName:     this.eventName,
      source:        this.source,
      version:       this.version,
      payload:       this.payload,
      correlationId: ctx.correlationId ?? this.correlationId,
      requestId:     ctx.requestId     ?? this.requestId,
      actorId:       ctx.actorId       ?? this.actorId,
      metadata:      ctx.metadata      != null
        ? { ...(this.metadata as object), ...(ctx.metadata as object) } as M
        : this.metadata,
    }) as unknown as this;
  }

  toString(): string {
    return `[${this.eventName} v${this.version} @ ${this.occurredAt}]`;
  }
}

// ─── createEvent() helper ─────────────────────────────────────────────────────
export function createEvent<P = unknown, M extends EventMetadata = EventMetadata>(
  eventName: EventName,
  source:    string,
  payload:   P,
  init?:     Partial<Omit<IBaseEventInit<P, M>, 'eventName' | 'source' | 'payload'>>,
): BaseEvent<P, M> {
  return new BaseEvent<P, M>({ ...init, eventName, source, payload });
}
