import { Injectable, Logger, Inject } from '@nestjs/common';
import { UserSnapshotService } from './user-snapshot.service';
import {
  SNAPSHOT_BULK_PAGE_SIZE,
  SNAPSHOT_BULK_SYNC_JOB,
  SNAPSHOT_BULK_SYNC_QUEUE,
} from './snapshot.constants';

export const PRISMA_SERVICE = 'PrismaService';
export const QUEUE_SERVICE = 'QueueService';

/**
 * Processor for the bulk-sync job.
 * Reads all users from Prisma (paginated) and upserts into MongoDB.
 * Dispatched once on first deploy or whenever a full re-sync is needed.
 */
@Injectable()
export class UserSnapshotBulkSyncProcessor {
  private readonly logger = new Logger(UserSnapshotBulkSyncProcessor.name);

  constructor(
    private readonly snapshotService: UserSnapshotService,
    @Inject(PRISMA_SERVICE) private readonly prismaService: any,
  ) {}

  /**
   * Entry point — called by QueueModule processor when job name matches.
   * Registered via @ProcessJob decorator in the real implementation.
   */
  async process(_job: { id: string }): Promise<void> {
    this.logger.log('[BulkSync] Starting full user snapshot sync...');

    let cursor: string | undefined = undefined;
    let totalProcessed = 0;
    let totalFailed = 0;

    do {
      const users: any[] = await this.prismaService.users.findMany({
        take: SNAPSHOT_BULK_PAGE_SIZE,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        orderBy: { id: 'asc' },
        include: { educations: true, workExperiences: true },
      });

      if (!users.length) break;

      cursor = users[users.length - 1].id;

      const results = await Promise.allSettled(
        users.map((user) =>
          this.snapshotService.upsertSnapshot(mapPrismaToSnapshot(user)),
        ),
      );

      const failed = results.filter((r) => r.status === 'rejected').length;
      totalFailed += failed;
      totalProcessed += users.length;

      this.logger.log(
        `[BulkSync] Processed ${totalProcessed} users (${failed} failed in this page)`,
      );
    } while (cursor);

    this.logger.log(
      `[BulkSync] Complete. Total: ${totalProcessed}, Failed: ${totalFailed}`,
    );
  }
}

// ─── Mapper ───────────────────────────────────────────────────────────────────

function mapPrismaToSnapshot(user: any) {
  return {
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
  };
}
