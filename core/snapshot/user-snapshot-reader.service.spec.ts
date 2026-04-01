import { Test, TestingModule } from '@nestjs/testing';
import {
  UserSnapshotReaderService,
  CACHE_SERVICE,
  PRISMA_SERVICE,
} from './user-snapshot-reader.service';
import { UserSnapshotService } from './user-snapshot.service';
import { UserSnapshot } from './user-snapshot.interface';

const makeSnapshot = (override: Partial<UserSnapshot> = {}): UserSnapshot => ({
  userId: 'user-1',
  username: 'john',
  slug: 'john',
  firstName: 'John',
  lastName: 'Doe',
  email: 'john@example.com',
  phone: null,
  profilePictureUrl: null,
  shortBio: null,
  gender: null,
  dateOfBirth: null,
  nationalityId: null,
  rankId: 1,
  rankName: null,
  rankIconUrl: null,
  accountStatusId: 1,
  accountStatusName: null,
  isActive: true,
  isSuspended: false,
  emailVerifiedAt: null,
  phoneVerifiedAt: null,
  educations: [],
  workExperiences: [],
  createdAt: new Date(),
  updatedAt: new Date(),
  syncedAt: new Date(),
  version: 1,
  ...override,
});

describe('UserSnapshotReaderService', () => {
  let reader: UserSnapshotReaderService;

  const mockSnapshotService = {
    findRawById: jest.fn(),
    findRawByUsername: jest.fn(),
    findRawByEmail: jest.fn(),
    findRawManyByIds: jest.fn(),
    existsRawById: jest.fn(),
    upsertSnapshot: jest.fn(),
  };

  const mockCacheService = {
    getOrSet: jest.fn(),
    get: jest.fn(),
    set: jest.fn(),
    invalidateByTag: jest.fn(),
  };

  const mockPrismaService = {
    users: { findUnique: jest.fn() },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UserSnapshotReaderService,
        { provide: UserSnapshotService, useValue: mockSnapshotService },
        { provide: CACHE_SERVICE, useValue: mockCacheService },
        { provide: PRISMA_SERVICE, useValue: mockPrismaService },
      ],
    }).compile();

    reader = module.get(UserSnapshotReaderService);
    jest.clearAllMocks();
  });

  // ─── findById ─────────────────────────────────────────────────────────────

  describe('findById', () => {
    it('returns snapshot from cache via getOrSet', async () => {
      const snap = makeSnapshot();
      mockCacheService.getOrSet.mockResolvedValueOnce(snap);

      const result = await reader.findById('user-1');

      expect(result).toEqual(snap);
      expect(mockCacheService.getOrSet).toHaveBeenCalledTimes(1);
    });

    it('falls back to Mongo on cache miss', async () => {
      const snap = makeSnapshot();

      // Simulate getOrSet calling the factory
      mockCacheService.getOrSet.mockImplementationOnce(
        async (_key: string, factory: () => Promise<any>) => factory(),
      );
      mockSnapshotService.findRawById.mockResolvedValueOnce(snap);

      const result = await reader.findById('user-1');

      expect(result).toEqual(snap);
      expect(mockSnapshotService.findRawById).toHaveBeenCalledWith('user-1');
    });

    it('falls back to Prisma when Mongo returns null', async () => {
      const prismaUser = {
        id: 'user-1',
        username: 'john',
        slug: 'john',
        firstName: 'John',
        lastName: 'Doe',
        email: 'john@example.com',
        phone: null,
        profilePictureUrl: null,
        shortBio: null,
        gender: null,
        dateOfBirth: null,
        nationalityId: null,
        rankId: 1,
        rankName: null,
        rankIconUrl: null,
        accountStatusId: 1,
        accountStatusName: null,
        isSuspended: false,
        emailVerifiedAt: null,
        phoneVerifiedAt: null,
        educations: [],
        workExperiences: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      mockCacheService.getOrSet.mockImplementationOnce(
        async (_key: string, factory: () => Promise<any>) => factory(),
      );
      mockSnapshotService.findRawById.mockResolvedValueOnce(null);
      mockPrismaService.users.findUnique.mockResolvedValueOnce(prismaUser);
      mockSnapshotService.upsertSnapshot.mockResolvedValueOnce(undefined);

      const result = await reader.findById('user-1');

      expect(result).not.toBeNull();
      expect(result?.userId).toBe('user-1');
      // Heal should be triggered (fire and forget — not awaited)
      await new Promise((r) => setTimeout(r, 10));
      expect(mockSnapshotService.upsertSnapshot).toHaveBeenCalled();
    });

    it('returns null when both Mongo and Prisma return null', async () => {
      mockCacheService.getOrSet.mockImplementationOnce(
        async (_key: string, factory: () => Promise<any>) => factory(),
      );
      mockSnapshotService.findRawById.mockResolvedValueOnce(null);
      mockPrismaService.users.findUnique.mockResolvedValueOnce(null);

      const result = await reader.findById('user-99');
      expect(result).toBeNull();
    });
  });

  // ─── existsById ───────────────────────────────────────────────────────────

  describe('existsById', () => {
    it('returns true when findById returns a snapshot', async () => {
      mockCacheService.getOrSet.mockResolvedValueOnce(makeSnapshot());
      expect(await reader.existsById('user-1')).toBe(true);
    });

    it('returns false when findById returns null', async () => {
      mockCacheService.getOrSet.mockResolvedValueOnce(null);
      expect(await reader.existsById('user-99')).toBe(false);
    });
  });

  // ─── findManyByIds ────────────────────────────────────────────────────────

  describe('findManyByIds', () => {
    it('returns empty array for empty input', async () => {
      expect(await reader.findManyByIds([])).toEqual([]);
    });

    it('merges cache hits and Mongo misses', async () => {
      const snap1 = makeSnapshot({ userId: 'user-1' });
      const snap2 = makeSnapshot({ userId: 'user-2', username: 'jane' });

      // user-1 hits cache, user-2 misses
      mockCacheService.get
        .mockResolvedValueOnce(snap1) // user-1 hit
        .mockResolvedValueOnce(null); // user-2 miss

      mockSnapshotService.findRawManyByIds.mockResolvedValueOnce([snap2]);
      mockCacheService.set.mockResolvedValueOnce(undefined);

      const result = await reader.findManyByIds(['user-1', 'user-2']);

      expect(result).toHaveLength(2);
      expect(result.map((r) => r.userId).sort()).toEqual(['user-1', 'user-2']);
    });
  });
});
