import { randomUUID } from 'crypto';
import { IBaseEvent } from './events.interface';
import { EventName, EventMetadata, PublishedEvent } from './events.types';
import {
  EVENT_NAME_SEPARATOR,
  EVENT_NAME_WILDCARD,
  DEFAULT_EVENT_VERSION,
} from './events.constants';

// ─── Event Name Builders ──────────────────────────────────────────────────────
export function createEventName(domain: string, ...actions: string[]): EventName {
  const segments = [domain, ...actions];

  if (process.env.NODE_ENV !== 'production') {
    for (const segment of segments) {
      if (!isValidNameSegment(segment)) {
        throw new Error(
          `[EventsModule] Invalid event name segment: "${segment}". ` +
          `Segments must be lowercase alphanumeric with hyphens only. ` +
          `E.g.: createEventName('posts', 'created')`,
        );
      }
    }
  }

  return segments.join(EVENT_NAME_SEPARATOR) as EventName;
}

/**
 * createWildcardPattern(domain)
 *
 * Returns a wildcard pattern for subscribing to all events in a domain.
 * Only valid for adapters that support wildcard subscriptions.
 *
 * Example:  createWildcardPattern('posts') → 'posts.*'
 */
export function createWildcardPattern(domain: string): EventName {
  return `${domain}${EVENT_NAME_SEPARATOR}${EVENT_NAME_WILDCARD}` as EventName;
}

/**
 * extractDomain(eventName)
 *
 * Returns the first segment of a dot-notation event name.
 * Useful for routing-by-domain in fan-out adapters.
 *
 * Example:  extractDomain('posts.created') → 'posts'
 */
export function extractDomain(eventName: EventName): string {
  return eventName.split(EVENT_NAME_SEPARATOR)[0] ?? eventName;
}

// ─── Validation ───────────────────────────────────────────────────────────────

/**
 * isBaseEvent(value)
 *
 * Type guard — narrows an unknown value to IBaseEvent<unknown>.
 * Used by adapters and middleware to validate incoming payloads
 * (e.g., when deserialising from a queue message body).
 */
export function isBaseEvent(value: unknown): value is IBaseEvent<unknown> {
  if (typeof value !== 'object' || value === null) return false;

  const ev = value as Record<string, unknown>;

  return (
    typeof ev['eventId']    === 'string' && ev['eventId'].length > 0 &&
    typeof ev['eventName']  === 'string' && ev['eventName'].length > 0 &&
    typeof ev['occurredAt'] === 'string' &&
    typeof ev['source']     === 'string' &&
    typeof ev['version']    === 'number' &&
    'payload' in ev
  );
}

/**
 * validateEventShape(event)
 *
 * Throws a descriptive error if the event is missing required fields.
 * Call this at adapter ingress points (e.g., when receiving from a queue)
 * to fail fast with a clear message rather than silently propagating bad data.
 */
export function validateEventShape(event: unknown): asserts event is IBaseEvent<unknown> {
  if (!isBaseEvent(event)) {
    const missing: string[] = [];

    if (typeof event !== 'object' || event === null) {
      throw new Error('[EventsModule] Event must be a non-null object.');
    }

    const ev = event as Record<string, unknown>;

    if (typeof ev['eventId']    !== 'string' || !ev['eventId'])    missing.push('eventId');
    if (typeof ev['eventName']  !== 'string' || !ev['eventName'])  missing.push('eventName');
    if (typeof ev['occurredAt'] !== 'string' || !ev['occurredAt']) missing.push('occurredAt');
    if (typeof ev['source']     !== 'string' || !ev['source'])     missing.push('source');
    if (typeof ev['version']    !== 'number')                       missing.push('version');
    if (!('payload' in ev))                                          missing.push('payload');

    throw new Error(
      `[EventsModule] Invalid event shape. Missing or invalid fields: [${missing.join(', ')}]. ` +
      `Received: ${safeSerialize(event)}`,
    );
  }
}

// ─── Metadata Normalisation ───────────────────────────────────────────────────

/**
 * normalizeEventMetadata(metadata)
 *
 * Ensures metadata is always a plain object, never null/undefined/primitive.
 * Merges with a timestamp indicating when the metadata was normalised.
 */
export function normalizeEventMetadata(
  metadata: EventMetadata | undefined,
  defaults?: EventMetadata,
): EventMetadata {
  return {
    ...(defaults ?? {}),
    ...(metadata ?? {}),
  };
}

// ─── Serialisation ────────────────────────────────────────────────────────────

/**
 * serializeEvent(event)
 *
 * Converts an event to a stable JSON string suitable for:
 *   - Queue message bodies (Bull, RabbitMQ, Kafka)
 *   - Outbox table storage
 *   - Audit log persistence
 *
 * Field order is deterministic — useful for content-based deduplication.
 */
export function serializeEvent<P>(event: IBaseEvent<P>): string {
  const ordered: Record<string, unknown> = {
    eventId:       event.eventId,
    eventName:     event.eventName,
    occurredAt:    event.occurredAt,
    source:        event.source,
    version:       event.version,
    payload:       event.payload,
  };

  if (event.correlationId) ordered['correlationId'] = event.correlationId;
  if (event.requestId)     ordered['requestId']     = event.requestId;
  if (event.actorId)       ordered['actorId']       = event.actorId;
  if (event.metadata && Object.keys(event.metadata).length > 0) {
    ordered['metadata'] = event.metadata;
  }

  return JSON.stringify(ordered);
}

/**
 * deserializeEvent<P>(json)
 *
 * Parses a JSON string back into a typed event envelope.
 * Validates shape after parsing — throws if malformed.
 *
 * Used by queue consumer adapters when reading messages off a broker.
 */
export function deserializeEvent<P = unknown>(json: string): IBaseEvent<P> {
  let parsed: unknown;

  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error(`[EventsModule] Failed to parse event JSON: ${json.slice(0, 200)}`);
  }

  validateEventShape(parsed);
  return parsed as IBaseEvent<P>;
}

// ─── ID & Timestamp Helpers ───────────────────────────────────────────────────

export function generateEventId(): string {
  return randomUUID();
}

export function generateEventTimestamp(): string {
  return new Date().toISOString();
}

/**
 * Constructs a minimal valid event envelope from partial data.
 * Used internally — not intended as a primary API.
 */
export function toPublishedEvent<P>(
  event: IBaseEvent<P>,
): PublishedEvent<P> {
  return Object.freeze({ ...event }) as PublishedEvent<P>;
}

/**
 * isoNow() — returns current ISO-8601 timestamp.
 */
export function isoNow(): string {
  return new Date().toISOString();
}

// ─── Naming Helpers ───────────────────────────────────────────────────────────

function isValidNameSegment(segment: string): boolean {
  return /^[a-z0-9][a-z0-9-]*$/.test(segment);
}

// ─── Safe Serialisation ───────────────────────────────────────────────────────

/**
 * safeSerialize(value)
 *
 * Best-effort JSON serialisation that never throws.
 * Truncates output to 500 chars to prevent log flooding.
 */
export function safeSerialize(value: unknown, maxLength = 500): string {
  try {
    const str = JSON.stringify(value, replacer);
    return str.length > maxLength ? str.slice(0, maxLength) + '…' : str;
  } catch {
    return String(value).slice(0, maxLength);
  }
}

function replacer(_key: string, value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Error)   return { name: value.name, message: value.message };
  return value;
}

// ─── Handler ID Generation ────────────────────────────────────────────────────

/**
 * generateHandlerId()
 *
 * Unique identifier assigned to each subscription.
 * Short — designed for logging, not for security.
 */
export function generateHandlerId(): string {
  return randomUUID().slice(0, 8);
}

// ─── Version Guard ────────────────────────────────────────────────────────────

/**
 * assertEventVersion(event, expectedVersion)
 *
 * Throws if the event's schema version doesn't match what the handler expects.
 * Call this at the top of version-sensitive handlers to fail fast.
 *
 * Example:
 *   assertEventVersion(event, 2);  // will throw if event.version !== 2
 */
export function assertEventVersion(
  event: IBaseEvent<unknown>,
  expectedVersion: number = DEFAULT_EVENT_VERSION,
): void {
  if (event.version !== expectedVersion) {
    throw new Error(
      `[EventsModule] Version mismatch for "${event.eventName}": ` +
      `expected v${expectedVersion}, received v${event.version}. ` +
      `EventId: ${event.eventId}`,
    );
  }
}
