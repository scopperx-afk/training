// src/shared/decorators/current-user.decorator.ts
import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { Request } from 'express';

/**
 * Minimal token attached to request.user by the Auth guard.
 * Only the fields that Users/domain modules are allowed to read.
 */
export interface RequestUser {
  id: string;
  email: string;
  username: string;
}

/**
 * @CurrentUser()        — returns the full RequestUser object
 * @CurrentUser('id')    — returns only request.user.id
 */
export const CurrentUser = createParamDecorator(
  (field: keyof RequestUser | undefined, ctx: ExecutionContext) => {
    const request = ctx.switchToHttp().getRequest<Request>();
    const user = request.user as RequestUser | undefined;
    if (!user) return undefined;
    return field ? user[field] : user;
  },
);
