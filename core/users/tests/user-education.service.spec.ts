// src/users/education/user-education.service.spec.ts
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { UserEducationService } from '../services/user-education.service';
import { PrismaService } from '../../prisma/prisma.service';
import {
  UserEducationCreatedEvent,
  UserEducationDeletedEvent,
  UserEducationUpdatedEvent,
} from '../user.events';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const USER_ID = 'user-uuid-1';
const OTHER_ID = 'user-uuid-2';
const EDU_ID = 'edu-uuid-1';

function makeEducation(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: EDU_ID,
    user_id: USER_ID,
    university_name: 'Cairo University',
    degree: 'BDS',
    field_of_study: 'engineering',
    start_date: new Date('2015-09-01'),
    end_date: new Date('2020-06-30'),
    description: null,
    created_at: new Date('2020-07-01'),
    updated_at: new Date('2020-07-01'),
    deleted_at: null,
    ...overrides,
  };
}

function buildPrismaMock() {
  return {
    educations: {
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

describe('UserEducationService', () => {
  let service: UserEducationService;
  let prisma: ReturnType<typeof buildPrismaMock>;
  let emitter: { emit: jest.Mock };

  beforeEach(async () => {
    prisma = buildPrismaMock();
    emitter = { emit: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UserEducationService,
        { provide: PrismaService, useValue: prisma },
        { provide: EventEmitter2, useValue: emitter },
      ],
    }).compile();

    service = module.get(UserEducationService);
  });

  afterEach(() => jest.clearAllMocks());

  // ── listEducations ────────────────────────────────────────────────────────

  describe('listEducations', () => {
    it('returns paginated result', async () => {
      const edu = makeEducation();
      (prisma.educations.findMany as jest.Mock).mockResolvedValue([edu]);
      (prisma.educations.count as jest.Mock).mockResolvedValue(1);

      const result = await service.listEducations(USER_ID, {
        page: 1,
        limit: 20,
      });

      expect(result.data).toHaveLength(1);
      expect(result.meta.total).toBe(1);
    });

    it('applies NOT_DELETED filter (deleted_at: null)', async () => {
      (prisma.educations.findMany as jest.Mock).mockResolvedValue([]);
      (prisma.educations.count as jest.Mock).mockResolvedValue(0);

      await service.listEducations(USER_ID, { page: 1, limit: 20 });

      expect(prisma.educations.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { user_id: USER_ID, deleted_at: null },
        }),
      );
    });

    it('calculates correct skip/take for page 2', async () => {
      (prisma.educations.findMany as jest.Mock).mockResolvedValue([]);
      (prisma.educations.count as jest.Mock).mockResolvedValue(0);

      await service.listEducations(USER_ID, { page: 2, limit: 10 });

      expect(prisma.educations.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 10, take: 10 }),
      );
    });
  });

  // ── getEducation ──────────────────────────────────────────────────────────

  describe('getEducation', () => {
    it('returns the record without deleted_at', async () => {
      const edu = makeEducation();
      (prisma.educations.findUnique as jest.Mock).mockResolvedValue(edu);

      const result = await service.getEducation(USER_ID, EDU_ID);

      expect(result).not.toHaveProperty('deleted_at');
      expect((result as Record<string, unknown>)['university_name']).toBe(
        'Cairo University',
      );
    });

    it('throws NotFoundException when record is null', async () => {
      (prisma.educations.findUnique as jest.Mock).mockResolvedValue(null);

      await expect(
        service.getEducation(USER_ID, EDU_ID),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('throws NotFoundException for soft-deleted records', async () => {
      (prisma.educations.findUnique as jest.Mock).mockResolvedValue(
        makeEducation({ deleted_at: new Date() }),
      );

      await expect(
        service.getEducation(USER_ID, EDU_ID),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('throws ForbiddenException for non-owner', async () => {
      (prisma.educations.findUnique as jest.Mock).mockResolvedValue(
        makeEducation({ user_id: OTHER_ID }),
      );

      await expect(
        service.getEducation(USER_ID, EDU_ID),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  // ── createEducation ───────────────────────────────────────────────────────

  describe('createEducation', () => {
    const dto = {
      universityName: 'Cairo University',
      degree: 'BDS',
      fieldOfStudy: 'engineering',
      startDate: '2015-09-01',
      endDate: '2020-06-30',
    };

    it('creates and returns an education record', async () => {
      const edu = makeEducation();
      (prisma.educations.create as jest.Mock).mockResolvedValue(edu);

      const result = await service.createEducation(USER_ID, dto);

      expect(result.university_name).toBe('Cairo University');
    });

    it('converts date strings to Date objects', async () => {
      const edu = makeEducation();
      (prisma.educations.create as jest.Mock).mockResolvedValue(edu);

      await service.createEducation(USER_ID, dto);

      expect(prisma.educations.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            start_date: new Date('2015-09-01'),
            end_date: new Date('2020-06-30'),
          }),
        }),
      );
    });

    it('emits UserEducationCreatedEvent', async () => {
      const edu = makeEducation();
      (prisma.educations.create as jest.Mock).mockResolvedValue(edu);

      await service.createEducation(USER_ID, dto);

      expect(emitter.emit).toHaveBeenCalledWith(
        UserEducationCreatedEvent.EVENT_NAME,
        expect.any(UserEducationCreatedEvent),
      );
    });
  });

  // ── updateEducation ───────────────────────────────────────────────────────

  describe('updateEducation', () => {
    it('throws NotFoundException for soft-deleted record', async () => {
      (prisma.educations.findUnique as jest.Mock).mockResolvedValue(
        makeEducation({ deleted_at: new Date() }),
      );

      await expect(
        service.updateEducation(USER_ID, EDU_ID, { degree: 'MSc' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('throws ForbiddenException for non-owner', async () => {
      (prisma.educations.findUnique as jest.Mock).mockResolvedValue(
        makeEducation({ user_id: OTHER_ID }),
      );

      await expect(
        service.updateEducation(USER_ID, EDU_ID, { degree: 'MSc' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('emits UserEducationUpdatedEvent on success', async () => {
      const edu = makeEducation();
      (prisma.educations.findUnique as jest.Mock).mockResolvedValue(edu);
      (prisma.educations.update as jest.Mock).mockResolvedValue(edu);

      await service.updateEducation(USER_ID, EDU_ID, { degree: 'MSc' });

      expect(emitter.emit).toHaveBeenCalledWith(
        UserEducationUpdatedEvent.EVENT_NAME,
        expect.any(UserEducationUpdatedEvent),
      );
    });
  });

  // ── deleteEducation ───────────────────────────────────────────────────────

  describe('deleteEducation', () => {
    it('soft-deletes by setting deleted_at', async () => {
      (prisma.educations.findUnique as jest.Mock).mockResolvedValue(
        makeEducation(),
      );
      (prisma.educations.update as jest.Mock).mockResolvedValue({});

      await service.deleteEducation(USER_ID, EDU_ID);

      expect(prisma.educations.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ deleted_at: expect.any(Date) }),
        }),
      );
    });

    it('emits UserEducationDeletedEvent', async () => {
      (prisma.educations.findUnique as jest.Mock).mockResolvedValue(
        makeEducation(),
      );
      (prisma.educations.update as jest.Mock).mockResolvedValue({});

      await service.deleteEducation(USER_ID, EDU_ID);

      expect(emitter.emit).toHaveBeenCalledWith(
        UserEducationDeletedEvent.EVENT_NAME,
        expect.any(UserEducationDeletedEvent),
      );
    });

    it('throws ForbiddenException for non-owner', async () => {
      (prisma.educations.findUnique as jest.Mock).mockResolvedValue(
        makeEducation({ user_id: OTHER_ID }),
      );

      await expect(
        service.deleteEducation(USER_ID, EDU_ID),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });
});
