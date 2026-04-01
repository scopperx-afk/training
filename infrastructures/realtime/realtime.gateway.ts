/**
 * realtime.gateway.ts
 *
 * Socket.IO gateway — the only entry point for WebSocket traffic.
 *
 * Responsibilities:
 *   • Authenticate connections (handshake → JWT → ISocketUser)
 *   • Register / deregister connections via ConnectionService
 *   • Route client events to Room/Presence/Realtime services
 *   • Heartbeat → presence TTL refresh
 *   • Rate limiting per socket
 *   • Join users into their personal room (user:{userId}) on connect
 *
 * Zero business logic lives here — all orchestration is delegated to
 * the service layer. This gateway is safe to use in any application.
 */

import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  ConnectedSocket,
  MessageBody,
  WsException,
} from '@nestjs/websockets';
import { Logger, Inject, UseGuards } from '@nestjs/common';
import { Server, Socket }            from 'socket.io';

import { SocketAuthStrategy }   from '../strategies/socket-auth.strategy';
import { ConnectionService }    from '../services/connection.service';
import { RoomService }          from '../services/room.service';
import { PresenceService }      from '../services/presence.service';
import { RealtimeService }      from '../services/realtime.service';
import { IAuthenticatedSocket } from '../interfaces/socket-user.interface';
import { IJoinRoomPayload,
         ILeaveRoomPayload,
         IGetMembersPayload }   from '../interfaces/socket-event.interface';
import {
  CLIENT_EVENTS,
  SERVER_EVENTS,
  REALTIME_MODULE_OPTIONS,
  DEFAULT_RATE_LIMIT_MAX,
  DEFAULT_RATE_LIMIT_WINDOW_MS,
} from '../constants/realtime.constants';
import {
  RealtimeModuleOptions,
  RateLimitBucket,
} from '../types/realtime.types';
import {
  userRoom,
  extractIp,
  isoNow,
} from '../utils/socket.utils';

@WebSocketGateway({
  // Options are merged at module level via RealtimeModule.createGatewayOptions()
  cors: { origin: '*', credentials: true },
  transports: ['websocket', 'polling'],
})
export class RealtimeGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(RealtimeGateway.name);

  /** Per-socket rate-limit buckets — reset on window expiry. */
  private readonly rateBuckets = new Map<string, RateLimitBucket>();

  private readonly rlMax:    number;
  private readonly rlWindow: number;

  constructor(
    private readonly auth:        SocketAuthStrategy,
    private readonly connections: ConnectionService,
    private readonly rooms:       RoomService,
    private readonly presence:    PresenceService,
    private readonly realtime:    RealtimeService,

    @Inject(REALTIME_MODULE_OPTIONS)
    private readonly options: RealtimeModuleOptions,
  ) {
    this.rlMax    = options.rateLimit?.maxEvents  ?? DEFAULT_RATE_LIMIT_MAX;
    this.rlWindow = options.rateLimit?.windowMs   ?? DEFAULT_RATE_LIMIT_WINDOW_MS;
  }

  // ─── Lifecycle ────────────────────────────────────────────────────────────

  afterInit(server: Server): void {
    // Wire the server reference into services that need it
    this.rooms.setServer(server);
    this.realtime.setServer(server);
    this.logger.log('RealtimeGateway initialised ✓');
  }

  // ─── Connection ───────────────────────────────────────────────────────────

  async handleConnection(socket: Socket): Promise<void> {
    // 1. Authenticate
    const user = await this.auth.authenticate(socket);
    if (!user) {
      socket.emit(SERVER_EVENTS.ERROR, { code: 'AUTH_FAILED', message: 'Authentication failed' });
      socket.disconnect(true);
      return;
    }

    // 2. Attach user to socket data
    (socket as IAuthenticatedSocket).data = {
      user,
      socketId:    socket.id,
      connectedAt: new Date(),
    };

    // 3. Register connection (enforces max-per-user cap)
    const accepted = await this.connections.register(
      socket.id,
      user,
      {
        ip:        extractIp({ headers: socket.handshake.headers as Record<string, string>, address: socket.handshake.address }),
        userAgent: socket.handshake.headers['user-agent'] as string | undefined,
        namespace: socket.nsp.name,
      },
    );

    if (!accepted) {
      socket.emit(SERVER_EVENTS.ERROR, { code: 'CONN_LIMIT', message: 'Too many connections' });
      socket.disconnect(true);
      return;
    }

    // 4. Auto-join personal room — enables emitToUser() delivery
    socket.join(userRoom(user.userId));

    // 5. Mark online
    await this.presence.setOnline(user.userId);

    // 6. Acknowledge
    socket.emit(SERVER_EVENTS.CONNECTED, {
      socketId:    socket.id,
      userId:      user.userId,
      connectedAt: isoNow(),
    });

    this.logger.log(`[+] ${socket.id} user=${user.userId}`);
  }

  // ─── Disconnection ────────────────────────────────────────────────────────

  async handleDisconnect(socket: Socket): Promise<void> {
    const conn = this.connections.getConnection(socket.id);
    if (!conn) return;

    const { userId } = conn;

    await this.rooms.leaveAll(socket.id);
    await this.connections.remove(socket.id);
    await this.presence.setOffline(userId);

    this.rateBuckets.delete(socket.id);

    this.logger.log(`[-] ${socket.id} user=${userId}`);
  }

  // ─── Heartbeat ────────────────────────────────────────────────────────────

  @SubscribeMessage(CLIENT_EVENTS.PING)
  async onPing(@ConnectedSocket() socket: IAuthenticatedSocket): Promise<void> {
    if (!this.checkRateLimit(socket.id)) return;

    const userId = socket.data?.user?.userId;
    if (!userId) return;

    await Promise.all([
      this.presence.heartbeat(userId),
      this.connections.refreshLastSeen(socket.id),
    ]);

    socket.emit(SERVER_EVENTS.PONG, { timestamp: isoNow() });
  }

  // ─── Room events ─────────────────────────────────────────────────────────

  @SubscribeMessage(CLIENT_EVENTS.JOIN_ROOM)
  async onJoinRoom(
    @ConnectedSocket() socket: IAuthenticatedSocket,
    @MessageBody() body: IJoinRoomPayload,
  ): Promise<void> {
    if (!this.checkRateLimit(socket.id)) return;
    if (!body?.roomId) return;

    const user    = socket.data?.user;
    const joined  = await this.rooms.join(socket.id, body.roomId);
    if (!joined) return;

    // Notify room members
    this.realtime.emitToRoom(
      body.roomId,
      SERVER_EVENTS.USER_JOINED_ROOM,
      { roomId: body.roomId, userId: user.userId, socketId: socket.id, timestamp: isoNow() },
      { includeSelf: false },
      socket.id,
    );
  }

  @SubscribeMessage(CLIENT_EVENTS.LEAVE_ROOM)
  async onLeaveRoom(
    @ConnectedSocket() socket: IAuthenticatedSocket,
    @MessageBody() body: ILeaveRoomPayload,
  ): Promise<void> {
    if (!this.checkRateLimit(socket.id)) return;
    if (!body?.roomId) return;

    const user = socket.data?.user;
    await this.rooms.leave(socket.id, body.roomId);

    this.realtime.emitToRoom(
      body.roomId,
      SERVER_EVENTS.USER_LEFT_ROOM,
      { roomId: body.roomId, userId: user.userId, socketId: socket.id, timestamp: isoNow() },
    );
  }

  @SubscribeMessage(CLIENT_EVENTS.GET_MEMBERS)
  async onGetMembers(
    @ConnectedSocket() socket: IAuthenticatedSocket,
    @MessageBody() body: IGetMembersPayload,
  ): Promise<void> {
    if (!this.checkRateLimit(socket.id)) return;
    if (!body?.roomId) return;

    const members = await this.rooms.getMembers(body.roomId);
    socket.emit(SERVER_EVENTS.ROOM_MEMBERS, {
      roomId:  body.roomId,
      members,
      count:   members.length,
    });
  }

  // ─── Rate limiting ────────────────────────────────────────────────────────

  /**
   * Token-bucket rate limiter — resets per window, O(1) per check.
   * Returns false and emits rt:error if the socket is over the limit.
   */
  private checkRateLimit(socketId: string): boolean {
    const now    = Date.now();
    let   bucket = this.rateBuckets.get(socketId);

    if (!bucket || now > bucket.resetAt) {
      bucket = { count: 0, resetAt: now + this.rlWindow };
      this.rateBuckets.set(socketId, bucket);
    }

    bucket.count++;

    if (bucket.count > this.rlMax) {
      const socket = this.server.sockets.sockets.get(socketId);
      socket?.emit(SERVER_EVENTS.ERROR, {
        code:    'RATE_LIMITED',
        message: `Too many events. Limit: ${this.rlMax}/${this.rlWindow}ms`,
      });
      return false;
    }

    return true;
  }
}
