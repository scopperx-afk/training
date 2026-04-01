/**
 * socket.utils.ts
 *
 * Pure utility functions — no side effects, no DI, fully testable.
 */

import { ISocketEvent } from '../interfaces/socket-event.interface';
import { IEmitOptions }  from '../interfaces/socket-event.interface';

// ─── Token extraction ─────────────────────────────────────────────────────────

/**
 * Extracts a raw JWT string from a Socket.IO handshake.
 * Checks, in order:
 *   1. handshake.auth.token         — recommended (doesn't appear in logs)
 *   2. Authorization header         — Bearer scheme
 *   3. handshake.query.token        — URL param fallback (less secure)
 *
 * Returns null if no token is found.
 */
export function extractTokenFromHandshake(
  handshake: {
    auth?:    Record<string, unknown>;
    headers?: Record<string, string | string[] | undefined>;
    query?:   Record<string, unknown>;
  },
): string | null {
  // 1. Preferred: { auth: { token: '...' } }
  const authToken = handshake.auth?.['token'];
  if (typeof authToken === 'string' && authToken.length > 0) {
    return authToken;
  }

  // 2. Authorization: Bearer <token>
  const authHeader = handshake.headers?.['authorization'];
  if (typeof authHeader === 'string') {
    const match = /^Bearer\s+(\S+)$/i.exec(authHeader);
    if (match?.[1]) return match[1];
  }

  // 3. Query param fallback (?token=...)
  const queryToken = handshake.query?.['token'];
  if (typeof queryToken === 'string' && queryToken.length > 0) {
    return queryToken;
  }

  return null;
}

// ─── Event envelope ───────────────────────────────────────────────────────────

/**
 * Wraps a raw data object in the standard ISocketEvent envelope.
 * Every server→client emission goes through this so clients always see
 * a consistent shape: { event, data, timestamp }.
 */
export function wrapEvent<T>(
  event:   string,
  data:    T,
  options?: Pick<IEmitOptions, 'correlationId' | 'requestId'>,
): ISocketEvent<T> {
  return {
    event,
    data,
    timestamp: new Date().toISOString(),
    ...(options?.correlationId || options?.requestId
      ? {
          meta: {
            correlationId: options.correlationId,
            requestId:     options.requestId,
          },
        }
      : {}),
  };
}

// ─── Room name helpers ────────────────────────────────────────────────────────

/**
 * Canonical room name for direct user messaging.
 * Guarantees one consistent room name regardless of which code path creates it.
 */
export function userRoom(userId: string): string {
  return `user:${userId}`;
}

/**
 * Canonical room name for a resource-scoped channel.
 * e.g. entityRoom('post', '123') → 'entity:post:123'
 */
export function entityRoom(type: string, id: string): string {
  return `entity:${type}:${id}`;
}

/**
 * Validates and sanitises an arbitrary room ID from client input.
 * Rejects IDs that are empty, too long, or contain illegal characters.
 * Returns the sanitised string or null if invalid.
 */
export function sanitizeRoomId(roomId: unknown): string | null {
  if (typeof roomId !== 'string') return null;
  const trimmed = roomId.trim();
  if (trimmed.length === 0 || trimmed.length > 128) return null;
  // Allow alphanumeric, hyphens, underscores, colons (for namespaced IDs)
  if (!/^[\w:.-]+$/.test(trimmed)) return null;
  return trimmed;
}

// ─── Misc ─────────────────────────────────────────────────────────────────────

/** ISO-8601 timestamp string of now. */
export function isoNow(): string {
  return new Date().toISOString();
}

/**
 * Safe JSON parse — returns null instead of throwing on invalid input.
 */
export function safeJsonParse<T = unknown>(json: string): T | null {
  try {
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

/**
 * Extracts the client IP from the Socket.IO handshake headers.
 * Respects X-Forwarded-For (set by reverse proxies).
 */
export function extractIp(
  handshake: { headers?: Record<string, string | string[] | undefined>; address?: string },
): string | undefined {
  const forwarded = handshake.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string') {
    return forwarded.split(',')[0]?.trim();
  }
  return handshake.address;
}
