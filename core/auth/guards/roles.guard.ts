import { Injectable, CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { AuthenticatedUser } from '../auth.types';


@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);

    // No roles required — allow through
    if (!required?.length) return true;

    const { user } = ctx.switchToHttp().getRequest<{
      user: AuthenticatedUser & { roles?: string[] };
    }>();

    if (!user) return false;

    return required.some(role => user.roles?.includes(role));
  }
}
