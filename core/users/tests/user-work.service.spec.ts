// src/users/work/user-work.service.spec.ts
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { UserWorkService } from '../services/user-work.service';
import { PrismaService } from '../../prisma/prisma.service';
import {
  UserWorkCreatedEvent,
  UserWorkDeletedEvent,
  UserWorkUpdatedEvent,
} from '../user.events';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const USER_ID = 'user-uuid-1';
const OTHER_ID = 'user-uuid-2';
const WORK_ID = 'work-uuid-1';

function makeWork(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: WORK_ID,
    user_id: USER_ID,
    company_name: 'Cairo Engineering Co.',
    position: 'Senior engineer',
    location: 'Cairo',
    start_date: new Date('2020-01-01'),
    end_date: null,
    is_current: true,
    description: null,
    created_at: new Date('2020-01-01'),
    updated_at: new Date('2020-01-01'),
    deleted_at: null,
    ...overrides,
  };
}

function buildPrismaMock() {
  return {
    work_experiences: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
    },
    $transaction: jest.fn((ops: unknown[]) => Promise.all(ops)),
  } as unknown as PrismaService;
}

// ─── Suite ────────────────────────────────────────────────────────────────────

describe('UserWorkService', () => {
  let service: UserWorkService;
  let prisma: ReturnType<typeof buildPrismaMock>;
  let emitter: { emit: jest.Mock };

  beforeEach(async () => {
    prisma = buildPrismaMock();
    emitter = { emit: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UserWorkService,
        { provide: PrismaService, useValue: prisma },
        { provide: EventEmitter2, useValue: emitter },
      ],
    }).compile();

    service = module.get(UserWorkService);
  });

  afterEach(() => jest.clearAllMocks());

  // ── listWork ──────────────────────────────────────────────────────────────

  describe('listWork', () => {
    it('returns paginated result', async () => {
      const work = makeWork();
      (prisma.work_experiences.findMany as jest.Mock).mockResolvedValue([work]);
      (prisma.work_experiences.count as jest.Mock).mockResolvedValue(1);

      const result = await service.listWork(USER_ID, { page: 1, limit: 20 });

      expect(result.data).toHaveLength(1);
      expect(result.meta.total).toBe(1);
    });

    it('filters by user_id and NOT_DELETED (deleted_at: null)', async () => {
      (prisma.work_experiences.findMany as jest.Mock).mockResolvedValue([]);
      (prisma.work_experiences.count as jest.Mock).mockResolvedValue(0);

      await service.listWork(USER_ID, { page: 1, limit: 20 });

      expect(prisma.work_experiences.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { user_id: USER_ID, deleted_at: null },
        }),
      );
    });
  });

  // ── getWork ───────────────────────────────────────────────────────────────

  describe('getWork', () => {
    it('returns work experience when found and owned', async () => {
      const work = makeWork();
      (prisma.work_experiences.findUnique as jest.Mock).mockResolvedValue(work);

      const result = await service.getWork(USER_ID, WORK_ID);

      // deleted_at must NOT be in the returned object
      expect(result).not.toHaveProperty('deleted_at');
      expect((result as Record<string, unknown>)['company_name']).toBe(
        'Cairo Dental Clinic',
      );
    });

    it('throws NotFoundException when record does not exist (null)', async () => {
      (prisma.work_experiences.findUnique as jest.Mock).mockResolvedValue(null);

      await expect(service.getWork(USER_ID, WORK_ID)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    /**
     * This is the regression test for the deleted_at bug.
     *
     * The original code checked `record.deleted_at !== undefined`.
     * Since WORK_SAFE_SELECT did not include deleted_at, the field was
     * always `undefined` in JS runtime — deleted records were silently
     * returned.  The fix: include deleted_at in the getWork select and
     * check !== null.
     */
    it('throws NotFoundException for soft-deleted record (deleted_at !== null)', async () => {
      const deletedWork = makeWork({ deleted_at: new Date() });
      (prisma.work_experiences.findUnique as jest.Mock).mockResolvedValue(
        deletedWork,
      );

      await expect(service.getWork(USER_ID, WORK_ID)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('throws ForbiddenException when work belongs to a different user', async () => {
      const work = makeWork({ user_id: OTHER_ID });
      (prisma.work_experiences.findUnique as jest.Mock).mockResolvedValue(work);

      await expect(service.getWork(USER_ID, WORK_ID)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });
  });

  // ── createWork ────────────────────────────────────────────────────────────

  describe('createWork', () => {
    const dto = {
      companyName: 'Cairo engineering Co.',
      position: 'Senior Engineer',
      startDate: '2020-01-01',
      isCurrent: true,
    };

    it('creates and returns a work record', async () => {
      const work = makeWork();
      (prisma.work_experiences.create as jest.Mock).mockResolvedValue(work);

      const result = await service.createWork(USER_ID, dto);

      expect(result.company_name).toBe('Cairo engineering Co.');
    });

    it('emits UserWorkCreatedEvent', async () => {
      const work = makeWork();
      (prisma.work_experiences.create as jest.Mock).mockResolvedValue(work);

      await service.createWork(USER_ID, dto);

      expect(emitter.emit).toHaveBeenCalledWith(
        UserWorkCreatedEvent.EVENT_NAME,
        expect.any(UserWorkCreatedEvent),
      );
    });
  });

  // ── updateWork ────────────────────────────────────────────────────────────

  describe('updateWork', () => {
    it('throws NotFoundException when work is soft-deleted', async () => {
      (prisma.work_experiences.findUnique as jest.Mock).mockResolvedValue(
        makeWork({ deleted_at: new Date() }),
      );

      await expect(
        service.updateWork(USER_ID, WORK_ID, { position: 'X' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('throws ForbiddenException for non-owner', async () => {
      (prisma.work_experiences.findUnique as jest.Mock).mockResolvedValue(
        makeWork({ user_id: OTHER_ID }),
      );

      await expect(
        service.updateWork(USER_ID, WORK_ID, { position: 'X' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('emits UserWorkUpdatedEvent on success', async () => {
      const work = makeWork();
      (prisma.work_experiences.findUnique as jest.Mock).mockResolvedValue(work);
      (prisma.work_experiences.update as jest.Mock).mockResolvedValue(work);

      await service.updateWork(USER_ID, WORK_ID, { position: 'Lead Engineer' });

      expect(emitter.emit).toHaveBeenCalledWith(
        UserWorkUpdatedEvent.EVENT_NAME,
        expect.any(UserWorkUpdatedEvent),
      );
    });
  });

  // ── deleteWork ────────────────────────────────────────────────────────────

  describe('deleteWork', () => {
    it('soft-deletes by setting deleted_at', async () => {
      (prisma.work_experiences.findUnique as jest.Mock).mockResolvedValue(
        makeWork(),
      );
      (prisma.work_experiences.update as jest.Mock).mockResolvedValue({});

      await service.deleteWork(USER_ID, WORK_ID);

      expect(prisma.work_experiences.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ deleted_at: expect.any(Date) }),
        }),
      );
    });

    it('emits UserWorkDeletedEvent', async () => {
      (prisma.work_experiences.findUnique as jest.Mock).mockResolvedValue(
        makeWork(),
      );
      (prisma.work_experiences.update as jest.Mock).mockResolvedValue({});

      await service.deleteWork(USER_ID, WORK_ID);

      expect(emitter.emit).toHaveBeenCalledWith(
        UserWorkDeletedEvent.EVENT_NAME,
        expect.any(UserWorkDeletedEvent),
      );
    });

    it('throws ForbiddenException when requester is not the owner', async () => {
      (prisma.work_experiences.findUnique as jest.Mock).mockResolvedValue(
        makeWork({ user_id: OTHER_ID }),
      );

      await expect(service.deleteWork(USER_ID, WORK_ID)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });
  });
});
