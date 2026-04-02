/**
 * notification-type.enum.ts
 *
 * Open string type — NOT a closed TypeScript enum.
 * Domain modules extend this by declaring their own typed constants.
 *
 * Example (in a posts module):
 *   export const POST_NOTIFICATION_TYPES = {
 *     LIKE:    'post.like',
 *     COMMENT: 'post.comment',
 *     MENTION: 'post.mention',
 *   } as const;
 *
 *   type PostNotificationType =
 *     typeof POST_NOTIFICATION_TYPES[keyof typeof POST_NOTIFICATION_TYPES];
 *
 * This is assignable to NotificationType and type-safe within the domain.
 */
export type NotificationType = string;

/** Built-in base types — shared across all domain modules. */
export const BaseNotificationTypes = {
  SYSTEM: 'system',
  ADMIN:  'admin',
} as const;
