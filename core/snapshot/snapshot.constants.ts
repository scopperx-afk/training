export const USER_READER = Symbol('USER_READER');

export const SNAPSHOT_CACHE_TTL_SECONDS = 300; // 5 min

export const SNAPSHOT_BULK_SYNC_QUEUE = 'snapshots.bulk-sync';
export const SNAPSHOT_SYNC_QUEUE = 'snapshots.sync';
export const SNAPSHOT_BULK_SYNC_JOB = 'bulk-sync';
export const SNAPSHOT_SYNC_JOB = 'sync-user';

export const SNAPSHOT_DLQ_QUEUE = 'snapshots.dlq';
export const SNAPSHOT_LAST_SYNC_CHECKPOINT_KEY =
  'snapshots:last_sync_checkpoint';

export const SNAPSHOT_MAX_RETRY_ATTEMPTS = 3;
export const SNAPSHOT_RETRY_DELAY_MS = 500;

export const SNAPSHOT_BULK_PAGE_SIZE = 100;
export const SNAPSHOT_RECOVERY_CONCURRENCY = 10;

export const buildSnapshotCacheKey = (userId: string) =>
  `users:snapshot:${userId}` as const;

export const buildSnapshotUsernameKey = (username: string) =>
  `users:snapshot:username:${username}` as const;

export const buildSnapshotEmailKey = (email: string) =>
  `users:snapshot:email:${email}` as const;

export const buildUserCacheTag = (userId: string) => `user:${userId}` as const;
