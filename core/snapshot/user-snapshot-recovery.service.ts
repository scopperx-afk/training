import { Injectable, Logger } from '@nestjs/common';
import { Inject } from '@nestjs/common';
import { UserSnapshotService } from './user-snapshot.service';
import {
  SNAPSHOT_LAST_SYNC_CHECKPOINT_KEY,
  SNAPSHOT_RECOVERY_CONCURRENCY,
  SNAPSHOT_SYNC_JOB,
  SNAPSHOT_SYNC_QUEUE,
} from './snapshot.constants';

export const REDIS_SERVICE = 'RedisService';
export const QUEUE_SERVICE = 'QueueService';
export const PRISMA_SERVICE = 'PrismaService';

@Injectable()
export class UserSnapshotRecoveryService {
  private readonly logger = new Logger(UserSnapshotRecoveryService.name);

  constructor(
    private readonly snapshotService: UserSnapshotService,
    @Inject(REDIS_SERVICE) private readonly redisService: any,
    @Inject(QUEUE_SERVICE) private readonly queueService: any,
    @Inject(PRISMA_SERVICE) private readonly prismaService: any,
  ) {}

  /**
   * Detects stale Mongo snapshots by comparing Prisma `updatedAt`
   * against the last recorded sync checkpoint stored in Redis.
   * Dispatches recovery jobs via QueueModule.
   */
  async run(): Promise<void> {
    this.logger.log('[Recovery] Starting snapshot recovery scan...');

    const checkpointRaw = await this.redisService
      .get(SNAPSHOT_LAST_SYNC_CHECKPOINT_KEY)
      .catch(() => null);

    const lastSyncedAt = checkpointRaw ? new Date(checkpointRaw) : new Date(0); // epoch — full re-sync if no checkpoint

    this.logger.log(
      `[Recovery] Last known sync checkpoint: ${lastSyncedAt.toISOString()}`,
    );

    // Fetch all users modified after last checkpoint (cursor-based pagination)
    let cursor: string | undefined = undefined;
    let totalDispatched = 0;

    do {
      const users: Array<{ id: string }> =
        await this.prismaService.users.findMany({
          where: { updatedAt: { gt: lastSyncedAt } },
          select: { id: true },
          take: 100,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
          orderBy: { id: 'asc' },
        });

      if (!users.length) break;

      cursor = users[users.length - 1].id;

      await Promise.allSettled(
        users.map((u) =>
          this.queueService.add(
            SNAPSHOT_SYNC_QUEUE,
            SNAPSHOT_SYNC_JOB,
            { userId: u.id },
            { attempts: 3, backoff: { type: 'exponential', delay: 500 } },
          ),
        ),
      );

      totalDispatched += users.length;
      this.logger.log(
        `[Recovery] Dispatched ${totalDispatched} sync jobs so far...`,
      );
    } while (cursor);

    // Update checkpoint to now
    const newCheckpoint = new Date().toISOString();
    await this.redisService
      .set(SNAPSHOT_LAST_SYNC_CHECKPOINT_KEY, newCheckpoint)
      .catch((err: any) =>
        this.logger.error(
          `[Recovery] Failed to update checkpoint: ${err.message}`,
        ),
      );

    this.logger.log(
      `[Recovery] Done. Total dispatched: ${totalDispatched}. New checkpoint: ${newCheckpoint}`,
    );
  }
}
