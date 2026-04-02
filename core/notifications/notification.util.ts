/**
 * notification.util.ts
 *
 * Pure utility functions — no side effects, no DI, fully testable.
 */

import { createHash }          from 'crypto';
import { NotificationChannel } from '../../domain/enums/notification-channel.enum';

// ─── Idempotency ─────────────────────────────────────────────────────────────

/**
 * Deterministic idempotency key for a (notification, channel) pair.
 * Redis SET NX with TTL=7d before every send to prevent duplicates.
 */
export function buildIdempotencyKey(
  notificationId: string,
  channel:        NotificationChannel,
  userId:         string,
): string {
  return createHash('sha256')
    .update(`${notificationId}:${channel}:${userId}`)
    .digest('hex')
    .slice(0, 32);
}

/**
 * Idempotency key for device-level push delivery.
 * Prevents re-sending to the same device token on job retry.
 */
export function buildPushIdempotencyKey(
  notificationId: string,
  deviceToken:    string,
): string {
  return createHash('sha256')
    .update(`${notificationId}:push:${deviceToken}`)
    .digest('hex')
    .slice(0, 32);
}

// ─── Aggregation ──────────────────────────────────────────────────────────────

/**
 * Formats an aggregated notification body.
 * "Ahmed liked your photo"           → count=1
 * "Ahmed and 1 other liked your photo" → count=2
 * "Ahmed and 49 others liked your photo" → count=50
 */
export function formatAggregatedBody(
  firstActorName: string,
  totalCount:     number,
  action:         string,
): string {
  if (totalCount === 1) {
    return `${firstActorName} ${action}`;
  }
  const others = totalCount - 1;
  const suffix = others === 1 ? 'other' : 'others';
  return `${firstActorName} and ${others} ${suffix} ${action}`;
}

// ─── ISO timestamp ────────────────────────────────────────────────────────────

export function isoNow(): string {
  return new Date().toISOString();
}

// ─── UUID ─────────────────────────────────────────────────────────────────────

export function generateId(): string {
  return crypto.randomUUID();
}

// ─── Null / undefined guard ───────────────────────────────────────────────────

export function isNonNull<T>(value: T | null | undefined): value is T {
  return value !== null && value !== undefined;
}

// ─── Safe JSON parse ─────────────────────────────────────────────────────────

export function safeJsonParse<T = unknown>(json: string): T | null {
  try {
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

// ─── Chunk array ─────────────────────────────────────────────────────────────

/**
 * Splits an array into chunks of at most `size`.
 * Used for batching FCM multicast requests (max 500 tokens).
 */
export function chunk<T>(arr: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    result.push(arr.slice(i, i + size));
  }
  return result;
}

// ─── Quiet-hour check ────────────────────────────────────────────────────────

/**
 * Returns true if the current UTC hour falls within a quiet-hour window.
 * quietStart=23, quietEnd=7 means "no push from 23:00 to 07:00".
 */
export function isQuietHour(quietStart: number, quietEnd: number): boolean {
  const hour = new Date().getUTCHours();
  if (quietStart <= quietEnd) {
    return hour >= quietStart && hour < quietEnd;
  }
  // Crosses midnight
  return hour >= quietStart || hour < quietEnd;
}
