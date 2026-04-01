import { Injectable, NestMiddleware } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';
import { PrismaService } from '../../prisma';
import { LoggerService } from '../../../infrastructures/logger';
import { AuthenticatedUser } from '../auth.types';


@Injectable()
export class SessionMiddleware implements NestMiddleware {
  private readonly log: ReturnType<LoggerService['child']>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {
    this.log = logger.child('SessionMiddleware');
  }

  use(req: Request, _res: Response, next: NextFunction): void {
    const user = (req as any).user as AuthenticatedUser | undefined;

    if (user?.userId) {
      // Fire-and-forget — never block the request
      this.prisma.user_sessions
        .updateMany({
          where: { user_id: user.userId, is_valid: true },
          data: { last_activity_at: new Date() },
        })
        .catch((err) =>
          this.log.error('Failed to update session activity', err, {
            userId: user.userId,
          }),
        );
    }

    next();
  }
}
