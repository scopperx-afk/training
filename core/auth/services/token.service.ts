import { Injectable, Inject } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigType } from '@nestjs/config';
import { PrismaService } from '../../prisma';
import { LoggerService } from '../../../infrastructures/logger';
import { authConfig } from '../auth.config';
import { TOKEN_CONFIG } from '../auth.constants';
import { AccessTokenPayload, RefreshTokenPayload } from '../auth.types';
import { IGenerateTokensResult } from '../interfaces/auth.interface';
import { hashSha256, generateSecureToken, expiresAt } from '../auth.utils';
import { InvalidTokenException, RevokedTokenException } from '../auth.errors';

@Injectable()
export class TokenService {
  private readonly log: ReturnType<LoggerService['child']>;

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,

    @Inject(authConfig.KEY)
    private readonly config: ConfigType<typeof authConfig>,
  ) {
    this.log = logger.child('TokenService');
  }

  // ─── Generate ─────────────────────────────────────────────────────────────

  async generateTokens(
    userId: string,
    deviceId?: string,
    ip?: string,
  ): Promise<IGenerateTokensResult> {
    const { jwtSecret, jwtRefreshSecret, jwtIssuer, jwtAudience } = this.config;
    const accessExpiryS = TOKEN_CONFIG.accessExpirySeconds;
    const refreshExpiryS = TOKEN_CONFIG.refreshExpirySeconds;

    const accessPayload: AccessTokenPayload = { sub: userId, type: 'access' };
    const refreshPayload: RefreshTokenPayload = {
      sub: userId,
      type: 'refresh',
      deviceId,
      ip,
    };

    const [accessToken, refreshToken] = await Promise.all([
      this.jwt.signAsync(accessPayload, {
        secret: jwtSecret,
        expiresIn: accessExpiryS,
        issuer: jwtIssuer,
        audience: jwtAudience,
      }),
      this.jwt.signAsync(refreshPayload, {
        secret: jwtRefreshSecret,
        expiresIn: refreshExpiryS,
      }),
    ]);

    const tokenHash = hashSha256(refreshToken);
    const expiry = new Date(Date.now() + refreshExpiryS * 1000);

    // Persist refresh token
    const tokenRecord = await this.prisma.tokens.create({
      data: {
        user_id: userId,
        token_type: 'refresh',
        token_hash: tokenHash,
        device_id: deviceId,
        ip_address: ip,
        expires_at: expiry,
        last_used_at: new Date(),
      },
    });

    // Create session record linked to this token
    const sessionTokenHash = hashSha256(generateSecureToken());
    await this.prisma.user_sessions.create({
      data: {
        user_id: userId,
        session_token_hash: sessionTokenHash,
        refresh_token_id: tokenRecord.id,
        device_id: deviceId,
        ip_address: ip,
        expires_at: expiry,
        last_activity_at: new Date(),
      },
    });

    this.log.debug('Tokens generated', { userId, deviceId });

    return { accessToken, refreshToken, expiresIn: accessExpiryS };
  }

  // ─── Verify ───────────────────────────────────────────────────────────────

  async verifyRefreshToken(token: string): Promise<RefreshTokenPayload> {
    try {
      const payload = await this.jwt.verifyAsync<RefreshTokenPayload>(token, {
        secret: this.config.jwtRefreshSecret,
      });

      if (payload.type !== 'refresh') throw new InvalidTokenException();

      // Validate against DB
      const tokenHash = hashSha256(token);
      const tokenRecord = await this.prisma.tokens.findUnique({
        where: { token_hash: tokenHash },
      });

      if (!tokenRecord) throw new InvalidTokenException();
      if (tokenRecord.is_revoked) throw new RevokedTokenException();
      if (tokenRecord.expires_at < new Date())
        throw new InvalidTokenException();

      // Touch last_used_at
      await this.prisma.tokens.update({
        where: { token_hash: tokenHash },
        data: { last_used_at: new Date() },
      });

      return payload;
    } catch (err) {
      if (
        err instanceof InvalidTokenException ||
        err instanceof RevokedTokenException
      )
        throw err;
      throw new InvalidTokenException();
    }
  }

  // ─── Revoke ───────────────────────────────────────────────────────────────

  async revokeToken(refreshToken: string): Promise<void> {
    const tokenHash = hashSha256(refreshToken);
    await this.prisma.tokens.updateMany({
      where: { token_hash: tokenHash },
      data: { is_revoked: true },
    });
  }

  async revokeAllUserTokens(userId: string): Promise<void> {
    await Promise.all([
      this.prisma.tokens.updateMany({
        where: { user_id: userId, is_revoked: false },
        data: { is_revoked: true },
      }),
      this.prisma.user_sessions.updateMany({
        where: { user_id: userId, is_valid: true },
        data: { is_valid: false },
      }),
    ]);

    this.log.info('All user tokens revoked', { userId });
  }

  // ─── Email Verification Token ─────────────────────────────────────────────

  async generateEmailVerificationToken(
    userId: string,
    email: string,
  ): Promise<string> {
    const token = generateSecureToken();
    const tokenHash = hashSha256(token);
    const expiry = new Date(
      Date.now() + TOKEN_CONFIG.emailVerifyExpiryHours * 3_600_000,
    );

    await this.prisma.email_verification_tokens.create({
      data: {
        user_id: userId,
        email,
        token_hash: tokenHash,
        expires_at: expiry,
      },
    });

    return token;
  }

  async verifyEmailToken(token: string): Promise<{ message: string }> {
    const tokenHash = hashSha256(token);
    const record = await this.prisma.email_verification_tokens.findUnique({
      where: { token_hash: tokenHash },
    });

    if (!record || record.is_used || record.expires_at < new Date()) {
      throw new InvalidTokenException();
    }

    await this.prisma.$transaction([
      this.prisma.email_verification_tokens.update({
        where: { token_hash: tokenHash },
        data: { is_used: true },
      }),
      this.prisma.users.update({
        where: { id: record.user_id },
        data: { email_verified_at: new Date() },
      }),
    ]);

    this.log.info('Email verified', { userId: record.user_id });
    return { message: 'Email verified successfully' };
  }

  // ─── Cleanup ──────────────────────────────────────────────────────────────

  async cleanupExpired(): Promise<void> {
    const now = new Date();

    await Promise.all([
      this.prisma.tokens.deleteMany({
        where: { OR: [{ expires_at: { lt: now } }, { is_revoked: true }] },
      }),
      this.prisma.user_sessions.deleteMany({
        where: { OR: [{ expires_at: { lt: now } }, { is_valid: false }] },
      }),
    ]);

    this.log.info('Expired tokens and sessions cleaned up');
  }
}
