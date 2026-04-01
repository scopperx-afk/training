/**
 * socket-event.interface.ts
 *
 * Contracts for every payload that flows between the gateway and clients.
 * All payloads are plain JSON-serialisable objects.
 */

// ─── Envelope ─────────────────────────────────────────────────────────────────

/** Standard wrapper for every event sent from server to client. */
export interface ISocketEvent<T = unknown> {
  event:     string;
  data:      T;
  timestamp: string;   // ISO-8601 — set by RealtimeService, not the caller
  meta?: {
    correlationId?: string;
    requestId?:     string;
  };
}

// ─── Emit options ─────────────────────────────────────────────────────────────

export interface IEmitOptions {
  /** Include sender socket in the emit (for room broadcasts). Default false. */
  includeSelf?:    boolean;
  /** Volatile — drop if transport is congested. Default false. */
  volatile?:       boolean;
  /** Compress payload. Default true. */
  compress?:       boolean;
  correlationId?:  string;
  requestId?:      string;
}

// ─── Client → Server payloads ─────────────────────────────────────────────────

export interface IJoinRoomPayload {
  roomId: string;
}

export interface ILeaveRoomPayload {
  roomId: string;
}

export interface IGetMembersPayload {
  roomId: string;
}

// ─── Server → Client payloads ─────────────────────────────────────────────────

export interface IConnectedPayload {
  socketId:    string;
  userId:      string;
  connectedAt: string;
}

export interface IPresenceChangedPayload {
  userId:    string;
  status:    'online' | 'offline';
  timestamp: string;
}

export interface IUserJoinedRoomPayload {
  roomId:    string;
  userId:    string;
  socketId:  string;
  timestamp: string;
}

export interface IUserLeftRoomPayload {
  roomId:    string;
  userId:    string;
  socketId:  string;
  timestamp: string;
}

export interface IRoomMembersPayload {
  roomId:  string;
  members: string[];   // userIds
  count:   number;
}

export interface IErrorPayload {
  code:    string;
  message: string;
}

// ─── Queue job payloads ───────────────────────────────────────────────────────

/** Payload for rt.emit-to-user queue job. */
export interface IEmitToUserJobPayload {
  userId: string;
  event:  string;
  data:   unknown;
  options?: IEmitOptions;
}

/** Payload for rt.emit-to-room queue job. */
export interface IEmitToRoomJobPayload {
  roomId: string;
  event:  string;
  data:   unknown;
  options?: IEmitOptions;
}

/** Payload for rt.broadcast queue job. */
export interface IBroadcastJobPayload {
  event:   string;
  data:    unknown;
  options?: IEmitOptions;
}

/** Payload for rt.kick-user queue job. */
export interface IKickUserJobPayload {
  userId: string;
  reason?: string;
}
