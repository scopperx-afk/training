/**
 * notification-type.enum.ts
 *
 * Open string enum — NOT a TypeScript enum (those are closed).
 * Domain modules extend this by declaring their own type constants
 * that are assignable to NotificationType.
 *
 * Example (in a future posts module):
 *   export const POST_NOTIFICATION_TYPES = {
 *     LIKE:    'post.like',
 *     COMMENT: 'post.comment',
 *     MENTION: 'post.mention',
 *   } as const;
 */
export type NotificationType = string;

/** Built-in base types — extend in domain modules, never hardcode strings. */
export const BaseNotificationTypes = {
  SYSTEM: 'system',
  ADMIN:  'admin',
} as const;
