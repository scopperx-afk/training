import { Test, TestingModule } from '@nestjs/testing';
import { UserSnapshotListener } from './user-snapshot.listener';
import { UserSnapshotService } from './user-snapshot.service';
import { CACHE_SERVICE } from './user-snapshot.listener';
import { USER_EVENTS } from './snapshot.events';

describe('UserSnapshotListener', () => {
  let listener: UserSnapshotListener;

  const mockSnapshotService = {
    createSnapshot: jest.fn(),
    updateProfile: jest.fn(),
    updateEmail: jest.fn(),
    markEmailVerified: jest.fn(),
    updatePhone: jest.fn(),
    markPhoneVerified: jest.fn(),
    updateProfilePicture: jest.fn(),
    updateAccountStatus: jest.fn(),
    updateRank: jest.fn(),
    suspend: jest.fn(),
    unsuspend: jest.fn(),
    addWork: jest.fn(),
    updateWork: jest.fn(),
    deleteWork: jest.fn(),
    addEducation: jest.fn(),
    updateEducation: jest.fn(),
    deleteEducation: jest.fn(),
  };

  const mockCacheService = {
    invalidateByTag: jest.fn().mockResolvedValue(undefined),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UserSnapshotListener,
        { provide: UserSnapshotService, useValue: mockSnapshotService },
        { provide: CACHE_SERVICE, useValue: mockCacheService },
      ],
    }).compile();

    listener = module.get(UserSnapshotListener);
    jest.clearAllMocks();
  });

  it('handleUserCreated — delegates to createSnapshot and invalidates cache', async () => {
    mockSnapshotService.createSnapshot.mockResolvedValueOnce(undefined);

    await listener.handleUserCreated({
      userId: 'user-1',
      username: 'john',
      slug: 'john',
      firstName: 'John',
      lastName: 'Doe',
      email: 'john@example.com',
      rankId: 1,
      accountStatusId: 1,
      occurredAt: new Date(),
    });

    expect(mockSnapshotService.createSnapshot).toHaveBeenCalledTimes(1);
    expect(mockCacheService.invalidateByTag).toHaveBeenCalledWith(
      'user:user-1',
    );
  });

  it('handleProfileUpdated — delegates to updateProfile', async () => {
    mockSnapshotService.updateProfile.mockResolvedValueOnce(undefined);

    await listener.handleProfileUpdated({
      userId: 'user-1',
      firstName: 'Updated',
      occurredAt: new Date(),
    });

    expect(mockSnapshotService.updateProfile).toHaveBeenCalledTimes(1);
  });

  it('retries on failure and does not throw after exhaustion', async () => {
    mockSnapshotService.updateProfile.mockRejectedValue(
      new Error('Mongo error'),
    );

    // Should not throw
    await expect(
      listener.handleProfileUpdated({
        userId: 'user-1',
        firstName: 'Updated',
        occurredAt: new Date(),
      }),
    ).resolves.toBeUndefined();

    expect(mockSnapshotService.updateProfile).toHaveBeenCalledTimes(3); // SNAPSHOT_MAX_RETRY_ATTEMPTS
  });

  it('handleWorkCreated — delegates to addWork', async () => {
    mockSnapshotService.addWork.mockResolvedValueOnce(undefined);

    await listener.handleWorkCreated({
      userId: 'user-1',
      work: {
        id: 'w-1',
        companyName: 'Acme',
        position: 'Engineer',
        startDate: null,
        endDate: null,
        description: null,
      },
      occurredAt: new Date(),
    });

    expect(mockSnapshotService.addWork).toHaveBeenCalledTimes(1);
  });

  it('handleEducationDeleted — delegates to deleteEducation', async () => {
    mockSnapshotService.deleteEducation.mockResolvedValueOnce(undefined);

    await listener.handleEducationDeleted({
      userId: 'user-1',
      educationId: 'edu-1',
      occurredAt: new Date(),
    });

    expect(mockSnapshotService.deleteEducation).toHaveBeenCalledTimes(1);
  });
});
