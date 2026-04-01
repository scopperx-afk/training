import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma';
import { AuthCacheService } from '../services/auth-cache.service';
import { AccessTokenPayload, AuthenticatedUser } from '../auth.types';


@Injectable()
export class JwtOptionalStrategy extends PassportStrategy(
  Strategy,
  'jwt-optional',
) {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: AuthCacheService,
    private readonly config: ConfigService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.get<string>('auth.jwtSecret')!,
    });
  }

  async validate(
    payload: AccessTokenPayload,
  ): Promise<AuthenticatedUser | null> {
    if (payload.type !== 'access') return null;

    try {
      const cached = await this.cache.getCachedUser(payload.sub);
      if (cached) return cached;

      const user = await this.prisma.users.findUnique({
        where: { id: payload.sub, deleted_at: null, is_suspended: false },
        select: {
          id: true,
          username: true,
          email: true,
          first_name: true,
          last_name: true,
        },
      });

      if (!user) return null;

      const authUser: AuthenticatedUser = {
        userId: user.id,
        username: user.username,
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
      };

      await this.cache.setCachedUser(user.id, authUser);
      return authUser;
    } catch {
      return null;
    }
  }
}
