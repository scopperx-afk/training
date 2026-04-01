/**
 * realtime.constants.ts
 *
 * Single source of truth for every magic string in the Realtime module.
 * Import from here — never hardcode strings in service files.
 */

// ─── DI Tokens ────────────────────────────────────────────────────────────────

export const REALTIME_MODULE_OPTIONS  = Symbol('REALTIME_MODULE_OPTIONS');
export const REALTIME_AUTH_VALIDATOR  = Symbol('REALTIME_AUTH_VALIDATOR');

// ─── WebSocket Events (Client ↔ Server) ──────────────────────────────────────

/**
 * Events the SERVER emits TO the client.
 * Namespaced with `rt:` to avoid collision with domain events.
 */
export const SERVER_EVENTS = {
  CONNECTED:        'rt:connected',         // Connection acknowledged
  ERROR:            'rt:error',             // Protocol-level error
  PONG:             'rt:pong',              // Heartbeat reply
  PRESENCE_CHANGED: 'rt:presence_changed',  // User came online / went offline
  USER_JOINED_ROOM: 'rt:user_joined_room',  // Someone joined a room you're in
  USER_LEFT_ROOM:   'rt:user_left_room',    // Someone left a room you're in
  ROOM_MEMBERS:     'rt:room_members',      // Room member snapshot response
  KICKED:           'rt:kicked',            // Socket was forcibly disconnected
} as const;

/**
 * Events the CLIENT sends TO the server.
 */
export const CLIENT_EVENTS = {
  PING:          'rt:ping',          // Heartbeat — keeps presence alive
  JOIN_ROOM:     'rt:join_room',     // { roomId: string }
  LEAVE_ROOM:    'rt:leave_room',    // { roomId: string }
  GET_MEMBERS:   'rt:get_members',   // { roomId: string }
} as const;

// ─── Redis Key Schema ─────────────────────────────────────────────────────────

/**
 * All Redis keys used by the Realtime module.
 * Prefix `rt:` isolates them from other modules.
 *
 * Key sizes (to reason about memory at 1M users):
 *   rt:conn:{socketId}         ~  300B  × connections
 *   rt:user:{userId}:sockets   ~   50B  × userId × (avg 2 sockets)
 *   rt:room:{roomId}:members   ~   50B  × member
 *   rt:presence:{userId}       ~  150B  × online users
 */
export const REDIS_KEYS = {
  /** Full connection record. TTL = CONNECTION_TTL_SECONDS */
  connection:   (socketId: string) => `rt:conn:${socketId}`,

  /** Set<socketId> for a given userId. No TTL — cleaned on disconnect. */
  userSockets:  (userId: string)   => `rt:user:${userId}:sockets`,

  /** Set<userId> of members in a room. TTL = ROOM_TTL_SECONDS */
  roomMembers:  (roomId: string)   => `rt:room:${roomId}:members`,

  /** Presence record. TTL refreshed on every heartbeat. */
  presence:     (userId: string)   => `rt:presence:${userId}`,

  /** Global counters hash — total connections, rooms, etc. */
  metrics:      'rt:metrics',
} as const;

// ─── Queue Integration ────────────────────────────────────────────────────────

export const REALTIME_QUEUE_NAME = 'realtime' as const;

export const REALTIME_JOB_NAMES = {
  EMIT_TO_USER:  'rt.emit-to-user',
  EMIT_TO_ROOM:  'rt.emit-to-room',
  BROADCAST:     'rt.broadcast',
  KICK_USER:     'rt.kick-user',
} as const;

// ─── Timing / Limits ──────────────────────────────────────────────────────────

/** How often the client must send rt:ping to stay "online". */
export const HEARTBEAT_INTERVAL_MS    = 30_000;

/**
 * Presence TTL = 3× heartbeat.
 * A socket that misses 2 consecutive heartbeats before the 3rd expires
 * is still considered online. Offline is declared after the 3rd miss.
 */
export const PRESENCE_TTL_SECONDS     = 90;

/** Connection record lifetime in Redis. Max WebSocket session. */
export const CONNECTION_TTL_SECONDS   = 86_400; // 24 h

/** How long a room key is kept in Redis after the last member leaves. */
export const ROOM_TTL_SECONDS         = 3_600;  // 1 h

/** Hard cap: sockets per userId. Excess connections are rejected. */
export const MAX_CONNECTIONS_PER_USER = 10;

/** Hard cap: members tracked per room. */
export const MAX_ROOM_MEMBERS         = 10_000;

/** Max events a single socket may emit per rate-limit window. */
export const DEFAULT_RATE_LIMIT_MAX   = 60;

/** Rate-limit window in milliseconds. */
export const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;
