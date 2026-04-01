import { Inject, Injectable, Logger } from '@nestjs/common';
import { IUserReader } from './user-reader.interface';
import { UserSnapshot } from './user-snapshot.interface';
import { UserSnapshotService } from './user-snapshot.service';
import {
  buildSnapshotCacheKey,
  buildSnapshotEmailKey,
  buildSnapshotUsernameKey,
  buildUserCacheTag,
  SNAPSHOT_CACHE_TTL_SECONDS,
} from './snapshot.constants';

// ─── Cache service contract ────────────────────────────────────────────────────
// Minimal interface matching CacheService — avoids coupling to the concrete class
// and fixes TS2347 (untyped function calls may not accept type arguments).

interface CacheGetOrSetOptions {
  ttlSeconds?: number;
  tags?: string[];
}

interface ICacheService {
  getOrSet<T>(
    key: string,
    factory: () => Promise<T>,
    options?: CacheGetOrSetOptions,
  ): Promise<T>;
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, options?: CacheGetOrSetOptions): Promise<void>;
  invalidateByTag(tag: string): Promise<void>;
}

// ─── DI tokens ────────────────────────────────────────────────────────────────

export const CACHE_SERVICE = 'CacheService';
export const PRISMA_SERVICE = 'PrismaService';

// ─── Service ──────────────────────────────────────────────────────────────────

@Injectable()
export class UserSnapshotReaderService implements IUserReader {
  private readonly logger = new Logger(UserSnapshotReaderService.name);

  constructor(
    private readonly snapshotService: UserSnapshotService,
    @Inject(CACHE_SERVICE) private readonly cacheService: ICacheService,
    @Inject(PRISMA_SERVICE) private readonly prismaService: any,
  ) {}

  // ─── findById ──────────────────────────────────────────────────────────────

  async findById(userId: string): Promise<UserSnapshot | null> {
    const cacheKey = buildSnapshotCacheKey(userId);
    const tag = buildUserCacheTag(userId);

    return this.cacheService.getOrSet<UserSnapshot | null>(
      cacheKey,
      async () => {
        const fromMongo = await this.snapshotService.findRawById(userId);
        if (fromMongo) return fromMongo;
        return this.fallbackToPrisma('id', userId);
      },
      { ttlSeconds: SNAPSHOT_CACHE_TTL_SECONDS, tags: [tag] },
    );
  }

  // ─── findByUsername ────────────────────────────────────────────────────────

  async findByUsername(username: string): Promise<UserSnapshot | null> {
    const cacheKey = buildSnapshotUsernameKey(username);

    return this.cacheService.getOrSet<UserSnapshot | null>(
      cacheKey,
      async () => {
        const fromMongo =
          await this.snapshotService.findRawByUsername(username);
        if (fromMongo) return fromMongo;
        return this.fallbackToPrisma('username', username);
      },
      { ttlSeconds: SNAPSHOT_CACHE_TTL_SECONDS },
    );
  }

  // ─── findByEmail ───────────────────────────────────────────────────────────

  async findByEmail(email: string): Promise<UserSnapshot | null> {
    const cacheKey = buildSnapshotEmailKey(email);

    return this.cacheService.getOrSet<UserSnapshot | null>(
      cacheKey,
      async () => {
        const fromMongo = await this.snapshotService.findRawByEmail(email);
        if (fromMongo) return fromMongo;
        return this.fallbackToPrisma('email', email);
      },
      { ttlSeconds: SNAPSHOT_CACHE_TTL_SECONDS },
    );
  }

  // ─── findManyByIds ─────────────────────────────────────────────────────────

  async findManyByIds(userIds: string[]): Promise<UserSnapshot[]> {
    if (!userIds.length) return [];

    const cacheResults = await Promise.all(
      userIds.map(async (userId) => {
        const cacheKey = buildSnapshotCacheKey(userId);
        const cached = await this.cacheService
          .get<UserSnapshot>(cacheKey)
          .catch(() => null);
        return { userId, cached };
      }),
    );

    const hits = cacheResults
      .filter((r) => r.cached !== null)
      .map((r) => r.cached as UserSnapshot);

    const missIds = cacheResults
      .filter((r) => r.cached === null)
      .map((r) => r.userId);

    if (!missIds.length) return hits;

    const fromMongo = await this.snapshotService.findRawManyByIds(missIds);

    await Promise.allSettled(
      fromMongo.map((snap) =>
        this.cacheService.set<UserSnapshot>(
          buildSnapshotCacheKey(snap.userId),
          snap,
          {
            ttlSeconds: SNAPSHOT_CACHE_TTL_SECONDS,
            tags: [buildUserCacheTag(snap.userId)],
          },
        ),
      ),
    );

    return [...hits, ...fromMongo];
  }

  // ─── existsById ────────────────────────────────────────────────────────────

  async existsById(userId: string): Promise<boolean> {
    const user = await this.findById(userId);
    return user !== null;
  }

  // ─── Critical Fallback ─────────────────────────────────────────────────────

  private async fallbackToPrisma(
    field: 'id' | 'username' | 'email',
    value: string,
  ): Promise<UserSnapshot | null> {
    this.logger.warn(
      `[UserReader] Mongo miss — falling back to Prisma (${field}=${value})`,
    );

    try {
      const where: Record<string, string> = { [field]: value };
      const user = await this.prismaService.users.findUnique({
        where,
        include: { educations: true, workExperiences: true },
      });

      if (!user) return null;

      const snapshot: UserSnapshot = mapPrismaUserToSnapshot(user);

      // Heal Mongo asynchronously — do not block the read path
      this.snapshotService
        .upsertSnapshot(snapshot)
        .catch((err: Error) =>
          this.logger.error(
            `[UserReader] Failed to heal Mongo snapshot for ${user.id}: ${err.message}`,
          ),
        );

      return snapshot;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(
        `[UserReader] Prisma fallback failed (${field}=${value}): ${message}`,
      );
      return null;
    }
  }
}

// ─── Mapper ───────────────────────────────────────────────────────────────────

function mapPrismaUserToSnapshot(user: any): UserSnapshot {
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
