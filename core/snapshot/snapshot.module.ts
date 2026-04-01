import { Module, Global } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import {
  UserSnapshotDocument,
  UserSnapshotSchema,
} from './user-snapshot.schema';
import { UserSnapshotService } from './user-snapshot.service';
import {
  UserSnapshotReaderService,
  CACHE_SERVICE as READER_CACHE_SERVICE,
  PRISMA_SERVICE as READER_PRISMA_SERVICE,
} from './user-snapshot-reader.service';
import {
  UserSnapshotRecoveryService,
  REDIS_SERVICE,
  QUEUE_SERVICE,
  PRISMA_SERVICE as RECOVERY_PRISMA_SERVICE,
} from './user-snapshot-recovery.service';
import { UserSnapshotListener } from './user-snapshot.listener';
import { UserSnapshotBulkSyncProcessor } from './user-snapshot-bulk-sync.job';
import { UserSnapshotSyncProcessor } from './user-snapshot-sync.processor';
import { USER_READER } from './snapshot.constants';

// Import infrastructure modules
import { CacheModule } from '../../infrastructures/cache/cache.module';
import { PrismaModule } from '../prisma/prisma.module';
import { RedisModule } from '../../infrastructures/redis/redis.module';
import { QueueModule } from '../../infrastructures/queue/queue.module';

// Import the actual service classes for aliasing
import { CacheService } from '../../infrastructures/cache/cache.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../../infrastructures/redis/redis.service';
import { QueueService } from '../../infrastructures/queue/queue.service';

const MONGO_MODEL_TOKEN = 'UserSnapshotDocument';

/**
 * SnapshotModule is @Global() — imported once in AppModule,
 * then USER_READER is available everywhere without re-importing.
 */
@Global()
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: MONGO_MODEL_TOKEN, schema: UserSnapshotSchema },
    ]),
    // Import infrastructure modules to make their providers available
    CacheModule,
    PrismaModule,
    RedisModule,
    QueueModule,
  ],
  providers: [
    // ── Core services ──────────────────────────────────────────────────────
    UserSnapshotService,

    // ── Reader (IUserReader implementation) ────────────────────────────────
    {
      provide: USER_READER,
      useClass: UserSnapshotReaderService,
    },

    // ── Infrastructure token aliases ───────────────────────────────────────
    // Use class references instead of strings for proper DI resolution
    {
      provide: READER_CACHE_SERVICE,
      useExisting: CacheService,
    },
    {
      provide: READER_PRISMA_SERVICE,
      useExisting: PrismaService,
    },
    {
      provide: REDIS_SERVICE,
      useExisting: RedisService,
    },
    {
      provide: QUEUE_SERVICE,
      useExisting: QueueService,
    },
    {
      provide: RECOVERY_PRISMA_SERVICE,
      useExisting: PrismaService,
    },

    // ── Recovery service ───────────────────────────────────────────────────
    UserSnapshotRecoveryService,

    // ── Event listener ─────────────────────────────────────────────────────
    UserSnapshotListener,

    // ── Job processors ─────────────────────────────────────────────────────
    UserSnapshotBulkSyncProcessor,
    UserSnapshotSyncProcessor,
  ],
  exports: [USER_READER, UserSnapshotService, UserSnapshotRecoveryService],
})
export class SnapshotModule {}