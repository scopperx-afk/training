import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { UserSnapshotService } from './user-snapshot.service';

const MONGO_MODEL_TOKEN = 'UserSnapshotDocument';

const mockModel = {
  create: jest.fn(),
  findOneAndUpdate: jest.fn(),
  findOne: jest.fn(),
  find: jest.fn(),
  countDocuments: jest.fn(),
};

describe('UserSnapshotService', () => {
  let service: UserSnapshotService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UserSnapshotService,
        {
          provide: getModelToken(MONGO_MODEL_TOKEN),
          useValue: mockModel,
        },
      ],
    }).compile();

    service = module.get(UserSnapshotService);
    jest.clearAllMocks();
  });

  // ─── createSnapshot ───────────────────────────────────────────────────────

  describe('createSnapshot', () => {
    it('should call model.create with correct shape', async () => {
      mockModel.create.mockResolvedValueOnce({});

      await service.createSnapshot({
        userId: 'user-1',
        username: 'john',
        slug: 'john',
        firstName: 'John',
        lastName: 'Doe',
        email: 'john@example.com',
        phone: null,
        rankId: 1,
        accountStatusId: 1,
        occurredAt: new Date(),
      });

      expect(mockModel.create).toHaveBeenCalledTimes(1);
      const arg = mockModel.create.mock.calls[0][0];
      expect(arg.userId).toBe('user-1');
      expect(arg.isActive).toBe(true); // accountStatusId === 1
      expect(arg.isSuspended).toBe(false);
      expect(arg.version).toBe(0);
    });

    it('should set isActive=false when accountStatusId !== 1', async () => {
      mockModel.create.mockResolvedValueOnce({});

      await service.createSnapshot({
        userId: 'user-2',
        username: 'jane',
        slug: 'jane',
        firstName: 'Jane',
        lastName: 'Doe',
        email: 'jane@example.com',
        rankId: 1,
        accountStatusId: 2,
        occurredAt: new Date(),
      });

      const arg = mockModel.create.mock.calls[0][0];
      expect(arg.isActive).toBe(false);
    });
  });

  // ─── updateProfile ────────────────────────────────────────────────────────

  describe('updateProfile', () => {
    it('should call findOneAndUpdate with only defined fields', async () => {
      const docMock = { toObject: jest.fn().mockReturnValue({}) };
      mockModel.findOneAndUpdate.mockResolvedValueOnce(docMock);

      await service.updateProfile({
        userId: 'user-1',
        firstName: 'Updated',
        occurredAt: new Date(),
      });

      const [filter, update] = mockModel.findOneAndUpdate.mock.calls[0];
      expect(filter).toEqual({ userId: 'user-1' });
      expect(update.$set.firstName).toBe('Updated');
      expect(update.$set).not.toHaveProperty('lastName'); // undefined field not included
      expect(update.$inc.version).toBe(1);
    });
  });

  // ─── addWork ──────────────────────────────────────────────────────────────

  describe('addWork', () => {
    it('should push work to workExperiences', async () => {
      mockModel.findOneAndUpdate.mockResolvedValueOnce({});

      const work = {
        id: 'w-1',
        companyName: 'Acme',
        position: 'Engineer',
        startDate: null,
        endDate: null,
        description: null,
      };

      await service.addWork({ userId: 'user-1', work, occurredAt: new Date() });

      const [, update] = mockModel.findOneAndUpdate.mock.calls[0];
      expect(update.$push.workExperiences).toEqual(work);
    });
  });

  // ─── deleteWork ───────────────────────────────────────────────────────────

  describe('deleteWork', () => {
    it('should pull work from workExperiences by id', async () => {
      mockModel.findOneAndUpdate.mockResolvedValueOnce({});

      await service.deleteWork({ userId: 'user-1', workId: 'w-1', occurredAt: new Date() });

      const [, update] = mockModel.findOneAndUpdate.mock.calls[0];
      expect(update.$pull.workExperiences).toEqual({ id: 'w-1' });
    });
  });

  // ─── existsRawById ────────────────────────────────────────────────────────

  describe('existsRawById', () => {
    it('returns true when count > 0', async () => {
      mockModel.countDocuments.mockResolvedValueOnce(1);
      expect(await service.existsRawById('user-1')).toBe(true);
    });

    it('returns false when count is 0', async () => {
      mockModel.countDocuments.mockResolvedValueOnce(0);
      expect(await service.existsRawById('user-99')).toBe(false);
    });
  });
});
