import { Injectable, NestMiddleware } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';
import { Reflector } from '@nestjs/core';
import { LoggerService } from '../../../infrastructures/logger';
import { AUDIT_LOG_KEY, AuditLogMeta } from '../decorators/audit-log.decorator';


@Injectable()
export class AuthMiddleware implements NestMiddleware {
  private readonly log: ReturnType<LoggerService['child']>;

  constructor(
    private readonly logger: LoggerService,
    private readonly reflector: Reflector,
  ) {
    this.log = logger.child('AuthMiddleware');
  }

  use(req: Request, _res: Response, next: NextFunction): void {
    const ip =
      (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ??
      req.socket?.remoteAddress ??
      'unknown';
    const userAgent = req.headers['user-agent'] ?? 'unknown';
    const userId = (req as any).user?.userId;

    // Attach to request for downstream use
    (req as any).clientIp = ip;
    (req as any).userAgent = userAgent;

    this.log.debug('Auth request', {
      method: req.method,
      path: req.path,
      ip,
      userId: userId ?? 'anonymous',
      userAgent,
    });

    next();
  }
}
