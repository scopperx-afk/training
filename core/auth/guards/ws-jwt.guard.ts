import {
  Injectable,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';


@Injectable()
export class WsJwtGuard extends AuthGuard('jwt') {
  getRequest(ctx: ExecutionContext) {
    const client = ctx.switchToWs().getClient<any>();

    const token =
      client.handshake?.auth?.token ??
      client.handshake?.headers?.authorization?.replace(/^Bearer\s+/i, '');

    // Synthesise an HTTP-like request object Passport can process
    return { headers: { authorization: `Bearer ${token ?? ''}` } };
  }

  handleRequest(err: any, user: any) {
    if (err || !user) {
      throw err ?? new UnauthorizedException('WebSocket authentication failed');
    }
    return user;
  }
}
