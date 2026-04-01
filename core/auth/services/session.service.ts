import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma';
import { LoggerService } from '../../../infrastructures/logger';
import { ISession } from '../interfaces/auth.interface';

@Injectable()
export class SessionService {
  private readonly log: ReturnType<LoggerService['child']>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {
    this.log = logger.child('SessionService');
  }

  // ─── Get Active Sessions ──────────────────────────────────────────────────

  async getActiveSessions(userId: string): Promise<ISession[]> {
    const sessions = await this.prisma.user_sessions.findMany({
      where: {
        user_id: userId,
        is_valid: true,
        expires_at: { gt: new Date() },
      },
      orderBy: { last_activity_at: 'desc' },
      select: {
        id: true,
        user_id: true,
        device_id: true,
        ip_address: true,
        is_valid: true,
        last_activity_at: true,
        expires_at: true,
        created_at: true,
      },
    });

    return sessions.map((s) => ({
      id: s.id,
      userId: s.user_id,
      deviceId: s.device_id ?? undefined,
      ipAddress: s.ip_address ?? undefined,
      isValid: s.is_valid ?? true,
      lastActivityAt: s.last_activity_at ?? new Date(),
      expiresAt: s.expires_at,
      createdAt: s.created_at ?? new Date(),
    }));
  }

  // ─── Revoke Single Session ────────────────────────────────────────────────

  async revokeSession(userId: string, sessionId: string): Promise<void> {
    const session = await this.prisma.user_sessions.findFirst({
      where: { id: sessionId, user_id: userId },
    });

    if (!session) return;

    await this.prisma.user_sessions.update({
      where: { id: sessionId },
      data: { is_valid: false },
    });

    // Also revoke the linked refresh token
    if (session.refresh_token_id) {
      await this.prisma.tokens
        .update({
          where: { id: session.refresh_token_id },
          data: { is_revoked: true },
        })
        .catch(() => {
          /* token may already be revoked */
        });
    }

    this.log.info('Session revoked', { userId, sessionId });
  }

  // ─── Revoke All Sessions ──────────────────────────────────────────────────

  async revokeAllSessions(
    userId: string,
    exceptSessionId?: string,
  ): Promise<number> {
    const where: any = { user_id: userId, is_valid: true };
    if (exceptSessionId) where.id = { not: exceptSessionId };

    const { count } = await this.prisma.user_sessions.updateMany({
      where,
      data: { is_valid: false },
    });

    this.log.info('All sessions revoked', { userId, count, exceptSessionId });
    return count;
  }

  // ─── Cleanup Expired ──────────────────────────────────────────────────────

  async cleanupExpired(): Promise<number> {
    const { count } = await this.prisma.user_sessions.deleteMany({
      where: {
        OR: [{ expires_at: { lt: new Date() } }, { is_valid: false }],
      },
    });

    this.log.info('Expired sessions cleaned up', { count });
    return count;
  }
}
