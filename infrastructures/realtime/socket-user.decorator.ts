/**
 * socket-user.decorator.ts
 *
 * @SocketUser() — param decorator for WebSocket gateway handlers.
 *
 * Usage:
 *   @SubscribeMessage('rt:join_room')
 *   onJoinRoom(
 *     @ConnectedSocket() socket: IAuthenticatedSocket,
 *     @MessageBody() body: IJoinRoomPayload,
 *     @SocketUser() user: ISocketUser,
 *   ) { ... }
 */

import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { ISocketUser }                            from '../interfaces/socket-user.interface';

export const SocketUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): ISocketUser => {
    const client = ctx.switchToWs().getClient<{ data?: { user?: ISocketUser } }>();
    return client.data?.user as ISocketUser;
  },
);
