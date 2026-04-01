import { Catch, ArgumentsHost, Injectable } from '@nestjs/common';
import { BaseWsExceptionFilter, WsException } from '@nestjs/websockets';
import { LoggerService } from './logger.service';

@Injectable()
@Catch()
export class LoggerWsExceptionFilter extends BaseWsExceptionFilter {
  private readonly logger: LoggerService;

  constructor(logger: LoggerService) {
    super();
    this.logger = logger.child('WsExceptionFilter') as LoggerService;
  }

  catch(exception: unknown, host: ArgumentsHost): void {
    const wsCtx  = host.switchToWs();
    const client  = wsCtx.getClient<{ id?: string }>();
    const clientId = client?.id ?? 'unknown';

    if (exception instanceof WsException) {
      // WsException = client-side mistake (bad payload, auth failure, etc.)
      this.logger.warn('WebSocket client error', {
        clientId,
        reason: exception.message,
        error:  exception.getError(),
      });
    } else if (exception instanceof Error) {
      // Unexpected server-side error
      this.logger.error('WebSocket unhandled exception', exception, { clientId });
    } else {
      this.logger.error('WebSocket unknown exception', undefined, {
        clientId,
        raw: String(exception),
      });
    }

    // Let NestJS send the WS error frame to the client
    super.catch(exception, host);
  }
}
