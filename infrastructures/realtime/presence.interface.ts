/**
 * presence.interface.ts
 *
 * Contracts for the presence subsystem.
 * Presence is authoritative in Redis with an in-memory cache as read-through.
 */

export type PresenceStatus = 'online' | 'offline' | 'away';

/** Full presence record stored per user. */
export interface IPresenceData {
  userId:      string;
  status:      PresenceStatus;
  /** Number of active socket connections for this user. */
  connections: number;
  onlineSince: string;    // ISO-8601 — set on first connection
  lastSeenAt:  string;    // ISO-8601 — refreshed on every heartbeat
  /** Optional extended status set by the client (e.g. "In a meeting"). */
  statusMessage?: string;
  /** Device / platform info, useful for multi-device presence. */
  devices?: string[];
}

/** Minimal snapshot returned by presence queries. */
export interface IPresenceSnapshot {
  userId:    string;
  status:    PresenceStatus;
  lastSeenAt: string;
}

/** Batch result from getPresenceMany(). */
export type PresenceMap = Map<string, IPresenceData | null>;
