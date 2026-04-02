/**
 * notification.controller.types.ts
 *
 * Shared request/response types for the notification controller.
 *
 * FIX: This file was imported by notification.controller.ts as
 * './notification.controller.types' but did not exist — causing a
 * TypeScript compile error.
 */

/**
 * Shape of the authenticated user attached by JwtAuthGuard.
 * Extend with additional fields your JWT payload carries.
 */
export interface AuthenticatedUser {
  /** Subject claim — the authenticated user's ID. */
  userId: string;
  /** Optional: email from JWT payload. */
  email?: string;
  /** Optional: roles from JWT payload. */
  roles?: string[];
}

/**
 * NestJS request object augmented with the authenticated user.
 * Used in controller handler signatures: `@Req() req: AuthenticatedRequest`.
 */
export interface AuthenticatedRequest {
  user: AuthenticatedUser;
}
