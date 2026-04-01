import { Injectable, Logger, Inject } from '@nestjs/common';
import { UserSnapshotService } from './user-snapshot.service';
import { buildUserCacheTag } from './snapshot.constants';

export const PRISMA_SERVICE = 'PrismaService';
export const CACHE_SERVICE = 'CacheService';

interface SyncUserJobPayload {
  userId: string;
}

/**
 * Processor for individual user sync jobs.
 * Triggered by UserSnapshotRecoveryService for each stale user.
 */
@Injectable()
export class UserSnapshotSyncProcessor {
  private readonly logger = new Logger(UserSnapshotSyncProcessor.name);

  constructor(
    private readonly snapshotService: UserSnapshotService,
    @Inject(PRISMA_SERVICE) private readonly prismaService: any,
    @Inject(CACHE_SERVICE) private readonly cacheService: any,
  ) {}

  async process(job: { data: SyncUserJobPayload }): Promise<void> {
    const { userId } = job.data;

    try {
      const user = await this.prismaService.users.findUnique({
        where: { id: userId },
        include: { educations: true, workExperiences: true },
      });

      if (!user) {
        this.logger.warn(
          `[SyncJob] User ${userId} not found in Prisma — skipping`,
        );
        return;
      }

      await this.snapshotService.upsertSnapshot({
        userId: user.id,
        username: user.username,
        slug: user.slug,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        phone: user.phone ?? null,
        profilePictureUrl: user.profilePictureUrl ?? null,
        shortBio: user.shortBio ?? null,
        gender: user.gender ?? null,
        dateOfBirth: user.dateOfBirth ?? null,
        nationalityId: user.nationalityId ?? null,
        rankId: user.rankId ?? 1,
        rankName: user.rankName ?? null,
        rankIconUrl: user.rankIconUrl ?? null,
        accountStatusId: user.accountStatusId ?? 1,
        accountStatusName: user.accountStatusName ?? null,
        isActive: user.accountStatusId === 1,
        isSuspended: user.isSuspended ?? false,
        emailVerifiedAt: user.emailVerifiedAt ?? null,
        phoneVerifiedAt: user.phoneVerifiedAt ?? null,
        educations: (user.educations ?? []).map((e: any) => ({
          id: e.id,
          universityName: e.universityName,
          degree: e.degree,
          fieldOfStudy: e.fieldOfStudy,
          startDate: e.startDate ?? null,
          endDate: e.endDate ?? null,
          description: e.description ?? null,
        })),
        workExperiences: (user.workExperiences ?? []).map((w: any) => ({
          id: w.id,
          companyName: w.companyName,
          position: w.position,
          startDate: w.startDate ?? null,
          endDate: w.endDate ?? null,
          description: w.description ?? null,
        })),
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
        syncedAt: new Date(),
        version: 0,
      });

      // Invalidate cache after successful sync
      await this.cacheService
        .invalidateByTag(buildUserCacheTag(userId))
        .catch((err: any) =>
          this.logger.warn(
            `[SyncJob] Cache invalidation failed for ${userId}: ${err.message}`,
          ),
        );

      this.logger.log(`[SyncJob] Synced user ${userId}`);
    } catch (err: any) {
      this.logger.error(
        `[SyncJob] Failed to sync user ${userId}: ${err.message}`,
        err.stack,
      );
      throw err; // Let BullMQ retry via job options
    }
  }
}
