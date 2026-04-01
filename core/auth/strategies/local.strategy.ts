import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-local';
import { PrismaService } from '../../prisma';
import { LoggerService } from '../../../infrastructures/logger';
import { AuthCacheService } from '../services/auth-cache.service';
import { SecurityService } from '../services/security.service';
import { verifyPassword } from '../auth.utils';
import { AuthenticatedUser } from '../auth.types';
import {
  InvalidCredentialsException,
  AccountSuspendedException,
  AccountInactiveException,
} from '../auth.errors';

@Injectable()
export class LocalStrategy extends PassportStrategy(Strategy, 'local') {
  private readonly log: ReturnType<LoggerService['child']>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: AuthCacheService,
    private readonly security: SecurityService,
    private readonly logger: LoggerService,
  ) {
    super({ usernameField: 'identifier', passwordField: 'password' });
    this.log = logger.child('LocalStrategy');
  }

  async validate(
    identifier: string,
    password: string,
  ): Promise<AuthenticatedUser> {
    // Hot path — try cache first
    let user = await this.cache.getCachedUserByIdentifier(identifier);

    if (!user) {
      user = await this.prisma.users.findFirst({
        where: {
          OR: [
            { email: identifier },
            { username: identifier },
            { phone: identifier },
          ],
          deleted_at: null,
        },
        include: { account_status: true },
      });

      if (user) await this.cache.setCachedUserByIdentifier(identifier, user);
    }

    if (!user) throw new InvalidCredentialsException();
    if (user.is_suspended) throw new AccountSuspendedException();

    if (user.account_status?.name !== 'active') {
      throw new AccountInactiveException(
        user.account_status?.name ?? 'unknown',
      );
    }

    const valid = await verifyPassword(password, user.password_hash);
    if (!valid) throw new InvalidCredentialsException();

    return {
      userId: user.id,
      username: user.username,
      email: user.email,
      firstName: user.first_name,
      lastName: user.last_name,
    };
  }
}
