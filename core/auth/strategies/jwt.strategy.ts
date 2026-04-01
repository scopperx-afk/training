import { Injectable, Inject, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigType } from '@nestjs/config';
import { PrismaService } from '../../prisma';
import { LoggerService } from '../../../infrastructures/logger';
import { AuthCacheService } from '../services/auth-cache.service';
import { authConfig } from '../auth.config';
import { AccessTokenPayload, AuthenticatedUser } from '../auth.types';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  private readonly log: ReturnType<LoggerService['child']>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: AuthCacheService,
    private readonly logger: LoggerService,

    @Inject(authConfig.KEY)
    config: ConfigType<typeof authConfig>,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.jwtSecret,
      issuer: config.jwtIssuer,
      audience: config.jwtAudience,
    });

    this.log = logger.child('JwtStrategy');
  }

  async validate(payload: AccessTokenPayload): Promise<AuthenticatedUser> {
    if (payload.type !== 'access') {
      throw new UnauthorizedException('Invalid token type');
    }

    // Hot path — try cache first
    const cached = await this.cache.getCachedUser(payload.sub);
    if (cached) return cached;

    const user = await this.prisma.users.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        username: true,
        email: true,
        first_name: true,
        last_name: true,
        account_status_id: true,
        is_suspended: true,
        deleted_at: true,
      },
    });

    if (!user) throw new UnauthorizedException('User not found');
    if (user.deleted_at)
      throw new UnauthorizedException('Account has been deleted');
    if (user.is_suspended)
      throw new UnauthorizedException('Account is suspended');
    if (user.account_status_id !== 1)
      throw new UnauthorizedException('Account is not active');

    const authUser: AuthenticatedUser = {
      userId: user.id,
      username: user.username,
      email: user.email,
      firstName: user.first_name,
      lastName: user.last_name,
    };

    // Cache for next requests
    await this.cache.setCachedUser(user.id, authUser);

    return authUser;
  }
}
