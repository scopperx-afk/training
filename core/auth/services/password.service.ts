import { Injectable, Inject } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { RedisService } from '../../../infrastructures/redis';
import { PrismaService } from '../../prisma';
import { LoggerService } from '../../../infrastructures/logger';
import { authConfig } from '../auth.config';
import { AUTH_CACHE_KEYS, AUTH_CACHE_TTL } from '../auth.constants';
import {
  hashSha256,
  hashPassword,
  verifyPassword,
  generateSecureToken,
  expiresAt,
} from '../auth.utils';
import {
  InvalidTokenException,
  PasswordRecentlyUsedException,
  InvalidCredentialsException,
} from '../auth.errors';

const PASSWORD_HISTORY_CHECK = 5; // check last N passwords

@Injectable()
export class PasswordService {
  private readonly log: ReturnType<LoggerService['child']>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly logger: LoggerService,

    @Inject(authConfig.KEY)
    private readonly config: ConfigType<typeof authConfig>,
  ) {
    this.log = logger.child('PasswordService');
  }

  // ─── Hash / Verify ────────────────────────────────────────────────────────

  async hash(password: string): Promise<string> {
    return hashPassword(password);
  }

  async verify(password: string, hash: string): Promise<boolean> {
    return verifyPassword(password, hash);
  }

  // ─── History Check ────────────────────────────────────────────────────────

  async assertNotRecentlyUsed(
    userId: string,
    newPassword: string,
  ): Promise<void> {
    const history = await this.prisma.password_history.findMany({
      where: { user_id: userId },
      orderBy: { created_at: 'desc' },
      take: PASSWORD_HISTORY_CHECK,
      select: { password_hash: true },
    });

    for (const entry of history) {
      if (await verifyPassword(newPassword, entry.password_hash)) {
        throw new PasswordRecentlyUsedException();
      }
    }
  }

  // ─── Change Password (authenticated) ─────────────────────────────────────

  async change(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    const user = await this.prisma.users.findUnique({
      where: { id: userId },
      select: { password_hash: true },
    });

    if (!user) throw new InvalidCredentialsException();

    const valid = await verifyPassword(currentPassword, user.password_hash);
    if (!valid) throw new InvalidCredentialsException();

    await this.assertNotRecentlyUsed(userId, newPassword);

    const newHash = await hashPassword(newPassword);

    await this.prisma.$transaction([
      this.prisma.users.update({
        where: { id: userId },
        data: { password_hash: newHash, password_reset_at: new Date() },
      }),
      this.prisma.password_history.create({
        data: { user_id: userId, password_hash: newHash },
      }),
    ]);

    this.log.audit('Password changed', { userId });
  }

  // ─── Reset Password via OTP reset-token ───────────────────────────────────

  async generateResetToken(userId: string): Promise<string> {
    const token = generateSecureToken();
    const tokenHash = hashSha256(token);
    const expiry = expiresAt(AUTH_CACHE_TTL.passwordResetToken);

    await this.redis.set(
      AUTH_CACHE_KEYS.passwordResetToken(tokenHash),
      userId,
      { ttlSeconds: AUTH_CACHE_TTL.passwordResetToken },
    );

    this.log.debug('Password reset token generated', { userId });
    return token;
  }

  async resetWithToken(
    resetToken: string,
    newPassword: string,
  ): Promise<string> {
    const tokenHash = hashSha256(resetToken);
    const userId = await this.redis.get(
      AUTH_CACHE_KEYS.passwordResetToken(tokenHash),
    );

    if (!userId) throw new InvalidTokenException();

    await this.assertNotRecentlyUsed(userId, newPassword);

    const newHash = await hashPassword(newPassword);

    await this.prisma.$transaction([
      this.prisma.users.update({
        where: { id: userId },
        data: { password_hash: newHash, password_reset_at: new Date() },
      }),
      this.prisma.password_history.create({
        data: { user_id: userId, password_hash: newHash },
      }),
    ]);

    // Invalidate reset token
    await this.redis.del(AUTH_CACHE_KEYS.passwordResetToken(tokenHash));

    this.log.audit('Password reset completed', { userId });
    return userId;
  }
}
