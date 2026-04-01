// src/users/services/user-cache.service.spec.ts
import { Test, TestingModule } from '@nestjs/testing';
import { UserCacheService } from '../services/user-cache.service';
import { CacheAdapter } from '../../../infrastructures/cache/cache.adapter';
import { USER_CACHE_KEYS, USER_CACHE_TTL } from '../user-cache.constants';

function buildCacheMock() {
  return {
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue(undefined),
    delete: jest.fn().mockResolvedValue(undefined),
    deleteMany: jest.fn().mockResolvedValue(undefined),
  } as unknown as CacheAdapter;
}

const USER_ID = 'user-uuid-1';
const EMAIL = 'ahmed@example.com';
const USERNAME = 'ahmed';

describe('UserCacheService', () => {
  let service: UserCacheService;
  let cache: ReturnType<typeof buildCacheMock>;

  // ── With adapter ────────────────────────────────────────────────────────────

  describe('with CacheAdapter available', () => {
    beforeEach(async () => {
      cache = buildCacheMock();

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          UserCacheService,
          { provide: CacheAdapter, useValue: cache },
        ],
      }).compile();

      service = module.get(UserCacheService);
    });

    afterEach(() => jest.clearAllMocks());

    it('getMeProfile calls get with correct key', async () => {
      await service.getMeProfile(USER_ID);
      expect(cache.get).toHaveBeenCalledWith(USER_CACHE_KEYS.me(USER_ID));
    });

    it('setMeProfile calls set with correct key and TTL', async () => {
      const data = { id: USER_ID };
      await service.setMeProfile(USER_ID, data);

      expect(cache.set).toHaveBeenCalledWith(
        USER_CACHE_KEYS.me(USER_ID),
        data,
        { ttlSeconds: USER_CACHE_TTL.ME_PROFILE },
      );
    });

    it('getByEmail normalises nothing — caller is responsible for normalisation', async () => {
      await service.getByEmail(EMAIL);
      expect(cache.get).toHaveBeenCalledWith(USER_CACHE_KEYS.byEmail(EMAIL));
    });

    it('invalidateUser deletes me + safe keys', async () => {
      await service.invalidateUser(USER_ID);

      const deletedKeys = (cache.delete as jest.Mock).mock.calls.map(
        (c: string[]) => c[0],
      );
      expect(deletedKeys).toContain(USER_CACHE_KEYS.me(USER_ID));
      expect(deletedKeys).toContain(USER_CACHE_KEYS.safe(USER_ID));
    });

    it('invalidateUser also deletes email and username keys when provided', async () => {
      await service.invalidateUser(USER_ID, EMAIL, USERNAME);

      const deletedKeys = (cache.delete as jest.Mock).mock.calls.map(
        (c: string[]) => c[0],
      );
      expect(deletedKeys).toContain(USER_CACHE_KEYS.byEmail(EMAIL));
      expect(deletedKeys).toContain(USER_CACHE_KEYS.byUsername(USERNAME));
    });

    it('returns null and does not throw when cache.get fails', async () => {
      (cache.get as jest.Mock).mockRejectedValue(new Error('Redis timeout'));

      const result = await service.getMeProfile(USER_ID);
      expect(result).toBeNull();
    });

    it('does not throw when cache.set fails', async () => {
      (cache.set as jest.Mock).mockRejectedValue(new Error('Redis timeout'));

      await expect(service.setMeProfile(USER_ID, {})).resolves.toBeUndefined();
    });

    it('continues when one delete key fails during invalidation', async () => {
      (cache.delete as jest.Mock).mockRejectedValueOnce(new Error('fail'));

      await expect(service.invalidateUser(USER_ID)).resolves.toBeUndefined();
    });
  });

  // ── Without adapter (graceful degradation) ───────────────────────────────

  describe('without CacheAdapter (pass-through mode)', () => {
    beforeEach(async () => {
      const module: TestingModule = await Test.createTestingModule({
        providers: [UserCacheService],
      }).compile();

      service = module.get(UserCacheService);
    });

    it('getMeProfile returns null without calling any cache method', async () => {
      const result = await service.getMeProfile(USER_ID);
      expect(result).toBeNull();
    });

    it('setMeProfile resolves without error', async () => {
      await expect(service.setMeProfile(USER_ID, {})).resolves.toBeUndefined();
    });

    it('invalidateUser resolves without error', async () => {
      await expect(service.invalidateUser(USER_ID)).resolves.toBeUndefined();
    });
  });
});
