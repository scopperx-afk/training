/**
 * realtime.service.ts
 *
 * Primary public API of the Realtime module.
 * Exported and injected by any feature module that needs to push data
 * to connected WebSocket clients.
 *
 * Three delivery modes:
 *   emitToUser(userId, event, data)   — sends to all sockets of one user
 *   emitToRoom(roomId, event, data)   — sends to everyone in a room
 *   broadcast(event, data)            — sends to all connected clients
 *
 * Zero business logic lives here — callers decide what to send and when.
 *
 * Queue integration:
 *   Registers a job processor on the 'realtime' queue so any module can
 *   enqueue async emissions without a direct service reference:
 *     queueService.add({
 *       queueName: 'realtime',
 *       jobName:   'rt.emit-to-user',
 *       payload:   { userId, event: 'notification', data: { ... } },
 *     });
 */

import {
  Injectable,
  Optional,
  Logger,
  OnModuleInit,
  Inject,
} from '@nestjs/common';
import { Server }                from 'socket.io';
import { QueueService }          from '../../queue/queue.service';
import { ProcessJob }            from '../../queue/queue.decorator';
import { ProcessingJob }         from '../../queue/queue.types';
import { createQueueName, createJobName } from '../../queue/queue.utils';
import { EventBusAdapter }       from '../../events/event-bus.adapter';
import { ConnectionService }     from './connection.service';
import {
  IEmitOptions,
  IEmitToUserJobPayload,
  IEmitToRoomJobPayload,
  IBroadcastJobPayload,
  IKickUserJobPayload,
} from '../interfaces/socket-event.interface';
import {
  REALTIME_MODULE_OPTIONS,
  REALTIME_JOB_NAMES,
  REALTIME_QUEUE_NAME,
  SERVER_EVENTS,
} from '../constants/realtime.constants';
import { RealtimeModuleOptions } from '../types/realtime.types';
import { userRoom, wrapEvent, isoNow } from '../utils/socket.utils';

@Injectable()
export class RealtimeService implements OnModuleInit {
  private readonly logger = new Logger(RealtimeService.name);

  /** Set by the gateway after @WebSocketServer() is injected. */
  private server: Server | null = null;

  constructor(
    private readonly connections: ConnectionService,
    @Optional() private readonly queue: QueueService | null,
    @Optional() private readonly eventBus: EventBusAdapter | null,

    @Inject(REALTIME_MODULE_OPTIONS)
    private readonly options: RealtimeModuleOptions,
  ) {}

  async onModuleInit(): Promise<void> {
    // Subscribe to EventBus events and bridge them to WebSocket.
    // Example: when a domain event fires on the event bus, forward it to
    // the relevant user's socket — completely decoupled from domain code.
    //
    // Feature modules can wire their own subscriptions:
    //   eventBus.subscribe('notification.created', async (event) => {
    //     await realtimeService.emitToUser(event.payload.userId, 'notification', event.payload);
    //   });
    //
    // This service intentionally does NOT subscribe to domain events here,
    // keeping it free of business logic. Feature modules are responsible
    // for their own event→socket wiring.
  }

  /** Called by the gateway after the Socket.IO server is ready. */
  setServer(server: Server): void {
    this.server = server;
  }

  // ─── Emit to User ─────────────────────────────────────────────────────────

  /**
   * Emits an event to ALL sockets connected for a given userId.
   * Works across multiple nodes via the Redis Socket.IO adapter.
   */
  emitToUser<T = unknown>(
    userId:  string,
    event:   string,
    data:    T,
    options?: IEmitOptions,
  ): void {
    if (!this.server) {
      this.logger.warn(`emitToUser called before server init (user=${userId})`);
      return;
    }

    const payload = wrapEvent(event, data, options);
    const room    = userRoom(userId);

    let emitter = this.server.to(room);
    if (options?.volatile)  emitter = emitter.volatile  as typeof emitter;
    if (options?.compress === false) emitter = emitter.compress(false) as typeof emitter;

    emitter.emit(event, payload);
    this.logger.debug(`emitToUser → ${userId} [${event}]`);
  }

  // ─── Emit to Room ─────────────────────────────────────────────────────────

  emitToRoom<T = unknown>(
    roomId:   string,
    event:    string,
    data:     T,
    options?: IEmitOptions,
    /** Socket ID to exclude from delivery (usually the sender). */
    exceptSocketId?: string,
  ): void {
    if (!this.server) {
      this.logger.warn(`emitToRoom called before server init (room=${roomId})`);
      return;
    }

    const payload = wrapEvent(event, data, options);

    let emitter = exceptSocketId && !options?.includeSelf
      ? this.server.to(roomId).except(exceptSocketId)
      : this.server.to(roomId);

    if (options?.volatile)         emitter = emitter.volatile  as typeof emitter;
    if (options?.compress === false) emitter = emitter.compress(false) as typeof emitter;

    emitter.emit(event, payload);
    this.logger.debug(`emitToRoom → ${roomId} [${event}]`);
  }

  // ─── Broadcast ────────────────────────────────────────────────────────────

  broadcast<T = unknown>(event: string, data: T, options?: IEmitOptions): void {
    if (!this.server) {
      this.logger.warn('broadcast called before server init');
      return;
    }

    const payload  = wrapEvent(event, data, options);
    let   emitter  = this.server;
    if (options?.volatile) emitter = emitter.volatile as typeof emitter;

    (emitter as Server).emit(event, payload);
    this.logger.debug(`broadcast [${event}]`);
  }

  // ─── Kick user ────────────────────────────────────────────────────────────

  /**
   * Forcibly disconnects all sockets for a given userId.
   * Use for session revocation, bans, or admin actions.
   */
  async kickUser(userId: string, reason = 'session_revoked'): Promise<void> {
    if (!this.server) return;

    this.emitToUser(userId, SERVER_EVENTS.KICKED, { reason, timestamp: isoNow() });

    const socketIds = await this.connections.getSocketsForUser(userId);
    for (const sid of socketIds) {
      const socket = this.server.sockets.sockets.get(sid);
      socket?.disconnect(true);
    }

    this.logger.log(`Kicked all sockets for user ${userId} (reason: ${reason})`);
  }

  // ─── Queue job processors ─────────────────────────────────────────────────

  /** Process async emit-to-user jobs enqueued by other modules. */
  @ProcessJob(
    REALTIME_QUEUE_NAME as unknown as ReturnType<typeof createQueueName>,
    { jobName: REALTIME_JOB_NAMES.EMIT_TO_USER as unknown as ReturnType<typeof createJobName> },
  )
  async processEmitToUser(job: ProcessingJob<IEmitToUserJobPayload>): Promise<void> {
    const { userId, event, data, options } = job.payload;
    this.emitToUser(userId, event, data, options);
  }

  @ProcessJob(
    REALTIME_QUEUE_NAME as unknown as ReturnType<typeof createQueueName>,
    { jobName: REALTIME_JOB_NAMES.EMIT_TO_ROOM as unknown as ReturnType<typeof createJobName> },
  )
  async processEmitToRoom(job: ProcessingJob<IEmitToRoomJobPayload>): Promise<void> {
    const { roomId, event, data, options } = job.payload;
    this.emitToRoom(roomId, event, data, options);
  }

  @ProcessJob(
    REALTIME_QUEUE_NAME as unknown as ReturnType<typeof createQueueName>,
    { jobName: REALTIME_JOB_NAMES.BROADCAST as unknown as ReturnType<typeof createJobName> },
  )
  async processBroadcast(job: ProcessingJob<IBroadcastJobPayload>): Promise<void> {
    const { event, data, options } = job.payload;
    this.broadcast(event, data, options);
  }

  @ProcessJob(
    REALTIME_QUEUE_NAME as unknown as ReturnType<typeof createQueueName>,
    { jobName: REALTIME_JOB_NAMES.KICK_USER as unknown as ReturnType<typeof createJobName> },
  )
  async processKickUser(job: ProcessingJob<IKickUserJobPayload>): Promise<void> {
    await this.kickUser(job.payload.userId, job.payload.reason);
  }
}
