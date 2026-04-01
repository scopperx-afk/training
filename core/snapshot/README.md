# User Snapshot Module

Read model (projection) of user data kept in sync with **PostgreSQL (Prisma)** through an event-driven system.  
Other modules never query Prisma for user data — they use **`IUserReader`**, which reads from MongoDB with a Redis cache layer on top.

---

## Architecture

```
Prisma (PostgreSQL)  ← single source of truth, all writes happen here
  ↓ event emitted after every mutation
EventsModule (EventEmitter2 in-process + cross-service)
  ↓
UserSnapshotListener  (@OnEvent handlers, retry + backoff)
  ↓
MongoDB (user_snapshots collection)  ← read model
  ↓
UserSnapshotReaderService (IUserReader)
  ↓ cache-first
Redis (CacheService, TTL 5 min, tag-based invalidation)
  ↓ cache miss
MongoDB
  ↓ Mongo miss (critical fallback only)
Prisma (self-heal: upserts back to Mongo asynchronously)
```

---

## Module File Structure

```
snapshot/
├── index.ts                                  # Barrel — import from here
├── snapshot.module.ts                        # @Global() NestJS module
├── snapshot.constants.ts                     # Tokens, keys, TTLs, constants
├── schemas/
│   └── user-snapshot.schema.ts              # Mongoose schema + indexes
├── interfaces/
│   ├── user-snapshot.interface.ts           # UserSnapshot, EducationSnapshot, WorkSnapshot
│   └── user-reader.interface.ts             # IUserReader contract
├── events/
│   └── snapshot.events.ts                   # USER_EVENTS + all payload types
├── services/
│   ├── user-snapshot.service.ts             # Mongo write operations
│   ├── user-snapshot-reader.service.ts      # IUserReader implementation
│   └── user-snapshot-recovery.service.ts   # Stale-doc recovery after Mongo downtime
├── listeners/
│   └── user-snapshot.listener.ts           # @OnEvent handlers
├── jobs/
│   ├── user-snapshot-bulk-sync.job.ts      # Initial full load
│   └── user-snapshot-sync.processor.ts    # Per-user recovery job
└── tests/
    ├── user-snapshot.service.spec.ts
    ├── user-snapshot-reader.service.spec.ts
    └── user-snapshot.listener.spec.ts
```

---

## How Other Modules Use It

```ts
// In any module: inject USER_READER — never UserSnapshotService or Mongoose models
import { USER_READER, IUserReader } from '@/snapshot';

@Injectable()
export class FeedService {
  constructor(
    @Inject(USER_READER) private readonly userReader: IUserReader,
  ) {}

  async getAuthorCard(userId: string) {
    const user = await this.userReader.findById(userId);
    if (!user) throw new NotFoundException('User not found');
    return {
      id: user.userId,
      name: `${user.firstName} ${user.lastName}`,
      avatar: user.profilePictureUrl,
    };
  }
}
```

`SnapshotModule` is `@Global()` — import it once in `AppModule` and `USER_READER` is available everywhere.

---

## Events Handled

| Event | Handler | Mongo Op |
|---|---|---|
| `user.created` | `handleUserCreated` | `insertOne` |
| `user.profile.updated` | `handleProfileUpdated` | `findOneAndUpdate ($set)` |
| `user.email.changed` | `handleEmailChanged` | `findOneAndUpdate ($set)` |
| `user.email.verified` | `handleEmailVerified` | `findOneAndUpdate ($set)` |
| `user.phone.changed` | `handlePhoneChanged` | `findOneAndUpdate ($set)` |
| `user.phone.verified` | `handlePhoneVerified` | `findOneAndUpdate ($set)` |
| `user.profile-picture.updated` | `handleProfilePictureUpdated` | `findOneAndUpdate ($set)` |
| `user.account-status.changed` | `handleAccountStatusChanged` | `findOneAndUpdate ($set)` |
| `user.rank.changed` | `handleRankChanged` | `findOneAndUpdate ($set)` |
| `user.suspended` | `handleSuspended` | `findOneAndUpdate ($set)` |
| `user.unsuspended` | `handleUnsuspended` | `findOneAndUpdate ($set)` |
| `user.work.created` | `handleWorkCreated` | `$push workExperiences` |
| `user.work.updated` | `handleWorkUpdated` | `$set workExperiences.$` |
| `user.work.deleted` | `handleWorkDeleted` | `$pull workExperiences` |
| `user.education.created` | `handleEducationCreated` | `$push educations` |
| `user.education.updated` | `handleEducationUpdated` | `$set educations.$` |
| `user.education.deleted` | `handleEducationDeleted` | `$pull educations` |

---

## Core Rules

| Rule | Detail |
|---|---|
| Prisma is the source of truth | All writes go through `UsersService` (Prisma only) |
| MongoDB is read-only from outside | No module writes directly to MongoDB |
| `IUserReader` is the only interface | Inject `USER_READER` — never `UserSnapshotService` |
| Cache sits above Mongo | Redis (5 min TTL) → Mongo → Prisma (critical fallback only) |
| Sync is event-driven | Every Prisma mutation must emit a domain event |
| Listener retries on failure | Exponential backoff, max 3 attempts, then logs for recovery |
| Recovery sync heals stale docs | Triggered manually or after Mongo downtime |

---

## Emitting Events (in UsersService)

```ts
import { USER_EVENTS, UserProfileUpdatedPayload } from '@/snapshot';

// After prisma.users.update(...)
this.eventsService.publish(USER_EVENTS.PROFILE_UPDATED, {
  userId,
  firstName: dto.firstName,
  occurredAt: new Date(),
} satisfies UserProfileUpdatedPayload);
```

---

## Sync Strategies

### 1. Normal (event-driven) — default
In-process `EventEmitter2`, latency < 100 ms.

### 2. Initial load (bulk)
```ts
await queueService.add(SNAPSHOT_BULK_SYNC_QUEUE, SNAPSHOT_BULK_SYNC_JOB, {});
```
Reads Prisma in pages of 100 (cursor-based), upserts each user into MongoDB.

### 3. Recovery sync (after Mongo downtime)
```ts
await snapshotRecoveryService.run();
```
Compares `users.updatedAt` in Prisma vs checkpoint in Redis, dispatches `SNAPSHOT_SYNC_JOB` for each stale user.

---

## Consistency Guarantees

| Scenario | Behaviour |
|---|---|
| Event lost (process crash) | Recovery sync catches stale documents on next run |
| Mongo write fails after event | Listener retries (3× exponential backoff) |
| Cache stale after update | Tag-based invalidation fires immediately after every Mongo write |
| Multiple pods / cache divergence | Redis pub/sub broadcast via `CacheDistributedInvalidationService` |
| Concurrent updates | `version` field + `$inc` on every update (optimistic concurrency) |
| Mongo returns null unexpectedly | Reader falls back to Prisma and heals Mongo asynchronously |
