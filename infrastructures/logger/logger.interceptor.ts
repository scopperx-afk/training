import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
  HttpException,
} from '@nestjs/common';
import { Observable, throwError } from 'rxjs';
import { tap, catchError } from 'rxjs/operators';
import { Request, Response } from 'express';
import { LoggerService } from './logger.service';
import { IRequestContext } from './logger.interface';

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger: LoggerService;

  constructor(logger: LoggerService) {
    this.logger = logger.child('HTTP') as LoggerService;
  }

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    // Only handle HTTP context — skip WS / RPC / queues
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const http = context.switchToHttp();
    const req  = http.getRequest<Request & { requestContext?: IRequestContext }>();
    const res  = http.getResponse<Response>();

    const { method, originalUrl: url } = req;
    const startTime = req.requestContext?.startTime ?? Date.now();

    this.logger.debug(`→ ${method} ${url}`, {
      ip:        req.requestContext?.ip,
      userAgent: req.requestContext?.userAgent,
    });

    return next.handle().pipe(
      tap(() => {
        const durationMs  = Date.now() - startTime;
        const statusCode  = res.statusCode;

        this.logger.info(`← ${method} ${url}`, {
          httpMethod:  method,
          url,
          statusCode,
          durationMs,
        });
      }),
      catchError((error: unknown) => {
        const durationMs = Date.now() - startTime;
        const statusCode = error instanceof HttpException
          ? error.getStatus()
          : 500;

        if (statusCode >= 500) {
          this.logger.error(
            `✗ ${method} ${url}`,
            error,
            { httpMethod: method, url, statusCode, durationMs },
          );
        } else {
          // 4xx — client errors; warn rather than error to avoid alert fatigue
          this.logger.warn(`✗ ${method} ${url}`, {
            httpMethod:  method,
            url,
            statusCode,
            durationMs,
            reason: error instanceof HttpException
              ? error.message
              : String(error),
          });
        }

        return throwError(() => error);
      }),
    );
  }
}
