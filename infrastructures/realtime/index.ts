// ─── Module ───────────────────────────────────────────────────────────────────
export { RealtimeModule }       from './realtime.module';

// ─── Services (inject in feature modules) ────────────────────────────────────
export { RealtimeService }      from './services/realtime.service';
export { ConnectionService }    from './services/connection.service';
export { RoomService }          from './services/room.service';
export { PresenceService }      from './services/presence.service';

// ─── Adapter (register in main.ts) ───────────────────────────────────────────
export { RedisSocketAdapter }   from './adapters/redis-socket.adapter';

// ─── Decorator ────────────────────────────────────────────────────────────────
export { SocketUser }           from './decorators/socket-user.decorator';

// ─── Interfaces ───────────────────────────────────────────────────────────────
export type { ISocketUser }          from './interfaces/socket-user.interface';
export type { IAuthenticatedSocket } from './interfaces/socket-user.interface';
export type { ISocketConnection }    from './interfaces/socket-user.interface';
export type { ISocketEvent }         from './interfaces/socket-event.interface';
export type { IEmitOptions }         from './interfaces/socket-event.interface';
export type { IPresenceData }        from './interfaces/presence.interface';
export type { IPresenceSnapshot }    from './interfaces/presence.interface';
export type { PresenceStatus }       from './interfaces/presence.interface';

// ─── Types ────────────────────────────────────────────────────────────────────
export type { RealtimeModuleOptions }      from './types/realtime.types';
export type { RealtimeModuleAsyncOptions } from './types/realtime.types';
export type { SocketAuthValidator }        from './types/realtime.types';

// ─── Constants (for feature modules that subscribe to events) ─────────────────
export { SERVER_EVENTS, CLIENT_EVENTS, REALTIME_QUEUE_NAME, REALTIME_JOB_NAMES }
  from './constants/realtime.constants';

// ─── Utils (for feature modules building rooms) ───────────────────────────────
export { userRoom, entityRoom, sanitizeRoomId } from './utils/socket.utils';
