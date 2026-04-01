import { Injectable, NestMiddleware } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';
import { LoggerContextService } from './logger.context';
import { IRequestContext }      from './logger.interface';
import { REQUEST_ID_HEADER }    from './logger.constants';
import { generateRequestId }    from './logger.utils';

@Injectable()
export class LoggerMiddleware implements NestMiddleware {
  constructor(private readonly contextService: LoggerContextService) {}

  use(req: Request, res: Response, next: NextFunction): void {
    const incomingId = req.headers[REQUEST_ID_HEADER];
    const requestId  =
      (Array.isArray(incomingId) ? incomingId[0] : incomingId) ??
      generateRequestId();

    res.setHeader(REQUEST_ID_HEADER, requestId);

    const requestContext: IRequestContext = {
      requestId,
      method:    req.method,
      url:       req.originalUrl ?? req.url,
      ip:        this.extractIp(req),
      userAgent: req.headers['user-agent'],
      startTime: Date.now(),
    };

    (req as Request & { requestId: string }).requestId             = requestId;
    (req as Request & { requestContext: IRequestContext }).requestContext = requestContext;

    this.contextService.run({ requestContext }, () => next());
  }

  private extractIp(req: Request): string {
    const forwarded = req.headers['x-forwarded-for'];
    if (forwarded) {
      const ip = Array.isArray(forwarded) ? forwarded[0] : forwarded;
      return ip.split(',')[0].trim();
    }
    return req.socket?.remoteAddress ?? req.ip ?? 'unknown';
  }
}
