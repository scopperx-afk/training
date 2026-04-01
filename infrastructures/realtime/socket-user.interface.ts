/**
 * socket-user.interface.ts
 *
 * Describes the authenticated user attached to every socket connection.
 * Intentionally generic — no Prisma / domain types leak in here.
 * The consuming module provides the concrete shape via ISocketUser.
 */

// ─── User ─────────────────────────────────────────────────────────────────────

/**
 * Minimal user record attached to socket.data after authentication.
 * Mirrors AuthenticatedUser from the auth module but is defined here
 * so this module stays decoupled from the auth package.
 *
 * Additional fields (roles, permissions, etc.) can be added via the
 * RealtimeModuleOptions.authValidator factory.
 */
export interface ISocketUser {
  userId:    string;
  username?: string;
  email?:    string;
  firstName?: string;
  lastName?:  string;
  /** Any extra fields the authValidator chooses to attach. */
  [key: string]: unknown;
}

// ─── Connection ───────────────────────────────────────────────────────────────

/** Full record stored per socket in Redis + in-memory. */
export interface ISocketConnection {
  socketId:    string;
  userId:      string;
  connectedAt: string;     // ISO-8601
  lastSeenAt:  string;     // ISO-8601 — refreshed on each heartbeat
  rooms:       string[];   // rooms this socket has joined
  metadata: {
    ip?:        string;
    userAgent?: string;
    namespace?: string;
    [key: string]: unknown;
  };
}

// ─── Authenticated Socket ─────────────────────────────────────────────────────

import type { Socket } from 'socket.io';

/**
 * Augmented Socket.IO socket that carries authenticated user data.
 * Use the @SocketUser() decorator in gateway handlers to extract the user.
 *
 * socket.data is typed by Socket.IO via the generics mechanism:
 *   Socket<ListenEvents, EmitEvents, ServerSideEvents, SocketData>
 * We keep it simple here and use a plain cast in the decorator.
 */
export interface IAuthenticatedSocket extends Socket {
  data: {
    user:      ISocketUser;
    socketId:  string;      // === socket.id, stored here for convenience
    connectedAt: Date;
  };
}
