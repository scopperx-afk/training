import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { LoggerService } from './logger.service';

@Injectable()
@Catch()
export class LoggerExceptionFilter implements ExceptionFilter {
  private readonly logger: LoggerService;

  constructor(logger: LoggerService) {
    this.logger = logger.child('ExceptionFilter') as LoggerService;
  }

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request & { requestId?: string; startTime?: number }>();
    const res = ctx.getResponse<Response>();

    // Guard: if the response is already sent (e.g. streaming), bail out
    if (res.headersSent) return;

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    const method = req?.method ?? 'UNKNOWN';
    const url    = req?.originalUrl ?? req?.url ?? 'UNKNOWN';
    const durationMs = req?.startTime ? Date.now() - req.startTime : undefined;

    const responseBody: Record<string, unknown> = {
      statusCode: status,
      timestamp:  new Date().toISOString(),
      path:       url,
      ...(req?.requestId ? { requestId: req.requestId } : {}),
    };

    // Enrich response body for known HttpExceptions (preserves NestJS error shape)
    if (exception instanceof HttpException) {
      const httpResponse = exception.getResponse();
      if (typeof httpResponse === 'object' && httpResponse !== null) {
        Object.assign(responseBody, httpResponse);
        responseBody['statusCode'] = status; // always authoritative
      } else {
        responseBody['message'] = httpResponse;
      }
    }

    // Log at appropriate severity
    const meta = { httpMethod: method, url, statusCode: status, ...(durationMs !== undefined && { durationMs }) };

    if (status >= 500) {
      this.logger.error(`Unhandled exception: ${method} ${url}`, exception, meta);
    } else if (status >= 400) {
      this.logger.warn(`Client error: ${method} ${url}`, {
        ...meta,
        reason:
          exception instanceof HttpException
            ? exception.message
            : String(exception),
      });
    } else {
      this.logger.info(`Exception caught: ${method} ${url}`, meta);
    }

    res.status(status).json(responseBody);
  }
}
