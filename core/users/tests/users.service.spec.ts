// src/users/users.service.spec.ts
import { ConflictException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { UsersService, CreateUserData } from '../services/users.service';
import { PrismaService } from '../../prisma/prisma.service';
import {
  UserCreatedEvent,
  UserEmailChangedEvent,
  UserPhoneChangedEvent,
  UserProfilePictureUpdatedEvent,
  UserProfileUpdatedEvent,
} from '../user.events';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeUser(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'user-uuid-1',
    first_name: 'Ahmed',
    last_name: 'Hassan',
    username: 'ahmed',
    slug: 'ahmed',
    email: 'ahmed@example.com',
    phone: null,
    profile_picture_url: null,
    short_bio: null,
    date_of_birth: null,
    gender: null,
    nationality_id: null,
    user_rank_id: 1,
    account_status_id: 1,
    is_suspended: false,
    email_verified_at: null,
    phone_verified_at: null,
    created_at: new Date('2024-01-01'),
    updated_at: new Date('2024-01-01'),
    edited_at: null,
    ...overrides,
  };
}

// ─── Prisma mock factory ───────────────────────────────────────────────────────

function buildPrismaMock() {
  return {
    users: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
  } as unknown as PrismaService;
}

// ─── Suite ────────────────────────────────────────────────────────────────────

describe('UsersService', () => {
  let service: UsersService;
  let prisma: ReturnType<typeof buildPrismaMock>;
  let emitter: { emit: jest.Mock };

  beforeEach(async () => {
    prisma = buildPrismaMock();
    emitter = { emit: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: PrismaService, useValue: prisma },
        { provide: EventEmitter2, useValue: emitter },
      ],
    }).compile();

    service = module.get(UsersService);
  });

  afterEach(() => jest.clearAllMocks());

  // ── getMe ────────────────────────────────────────────────────────────────

  describe('getMe', () => {
    it('returns the user when found', async () => {
      const user = makeUser();
      (prisma.users.findUnique as jest.Mock).mockResolvedValue(user);

      const result = await service.getMe('user-uuid-1');
      expect(result).toEqual(user);
    });

    it('throws NotFoundException when user does not exist', async () => {
      (prisma.users.findUnique as jest.Mock).mockResolvedValue(null);

      await expect(service.getMe('missing')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  // ── getUserByEmail ────────────────────────────────────────────────────────

  describe('getUserByEmail', () => {
    it('normalises email to lowercase before querying', async () => {
      const user = makeUser();
      (prisma.users.findUnique as jest.Mock).mockResolvedValue(user);

      await service.getUserByEmail('AHMED@EXAMPLE.COM');

      expect(prisma.users.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { email: 'ahmed@example.com' },
        }),
      );
    });

    it('throws NotFoundException when not found', async () => {
      (prisma.users.findUnique as jest.Mock).mockResolvedValue(null);

      await expect(service.getUserByEmail('x@x.com')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  // ── createUser ────────────────────────────────────────────────────────────

  describe('createUser', () => {
    const createData: CreateUserData = {
      firstName: 'Ahmed',
      lastName: 'Hassan',
      username: 'ahmed',
      slug: 'ahmed',
      email: 'ahmed@example.com',
      passwordHash: 'hashed-password',
    };

    it('creates and returns the user', async () => {
      const user = makeUser();
      (prisma.users.create as jest.Mock).mockResolvedValue(user);

      const result = await service.createUser(createData);
      expect(result).toEqual(user);
    });

    it('normalises email on create', async () => {
      const user = makeUser();
      (prisma.users.create as jest.Mock).mockResolvedValue(user);

      await service.createUser({ ...createData, email: 'AHMED@EXAMPLE.COM' });

      expect(prisma.users.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ email: 'ahmed@example.com' }),
        }),
      );
    });

    it('emits UserCreatedEvent after successful creation', async () => {
      const user = makeUser();
      (prisma.users.create as jest.Mock).mockResolvedValue(user);

      await service.createUser(createData);

      expect(emitter.emit).toHaveBeenCalledWith(
        UserCreatedEvent.EVENT_NAME,
        expect.any(UserCreatedEvent),
      );
    });
  });

  // ── updateProfile ─────────────────────────────────────────────────────────

  describe('updateProfile', () => {
    it('throws NotFoundException when user does not exist', async () => {
      (prisma.users.findUnique as jest.Mock).mockResolvedValue(null);

      await expect(
        service.updateProfile('missing', { firstName: 'X' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('skips DB update and returns current user when dto is empty', async () => {
      const user = makeUser();
      // assertExists call
      (prisma.users.findUnique as jest.Mock)
        .mockResolvedValueOnce({ id: user.id })
        // getUserById fallback call
        .mockResolvedValueOnce(user);

      const result = await service.updateProfile(user.id, {});
      expect(result).toEqual(user);
      expect(prisma.users.update).not.toHaveBeenCalled();
    });

    it('updates and emits UserProfileUpdatedEvent with changed fields', async () => {
      const user = makeUser({ first_name: 'New' });
      (prisma.users.findUnique as jest.Mock).mockResolvedValue({ id: user.id });
      (prisma.users.update as jest.Mock).mockResolvedValue(user);

      await service.updateProfile(user.id, { firstName: 'New' });

      expect(emitter.emit).toHaveBeenCalledWith(
        UserProfileUpdatedEvent.EVENT_NAME,
        expect.objectContaining({ changedFields: ['firstName'] }),
      );
    });
  });

  // ── updateEmail ──────────────────────────────────────────────────────────

  describe('updateEmail', () => {
    it('throws ConflictException when email belongs to another user', async () => {
      (prisma.users.findUnique as jest.Mock)
        .mockResolvedValueOnce({ id: 'user-uuid-1' }) // assertExists
        .mockResolvedValueOnce({ id: 'other-user' }); // conflict check

      await expect(
        service.updateEmail('user-uuid-1', { email: 'taken@example.com' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('resets email_verified_at to null on success', async () => {
      const user = makeUser({ email_verified_at: null });
      (prisma.users.findUnique as jest.Mock)
        .mockResolvedValueOnce({ id: 'user-uuid-1' }) // assertExists
        .mockResolvedValueOnce(null); // no conflict

      (prisma.users.update as jest.Mock).mockResolvedValue(user);

      await service.updateEmail('user-uuid-1', { email: 'new@example.com' });

      expect(prisma.users.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ email_verified_at: null }),
        }),
      );
    });

    it('emits UserEmailChangedEvent', async () => {
      const user = makeUser();
      (prisma.users.findUnique as jest.Mock)
        .mockResolvedValueOnce({ id: user.id })
        .mockResolvedValueOnce(null);

      (prisma.users.update as jest.Mock).mockResolvedValue(user);

      await service.updateEmail(user.id, { email: 'new@example.com' });

      expect(emitter.emit).toHaveBeenCalledWith(
        UserEmailChangedEvent.EVENT_NAME,
        expect.any(UserEmailChangedEvent),
      );
    });
  });

  // ── updatePhone ──────────────────────────────────────────────────────────

  describe('updatePhone', () => {
    it('resets phone_verified_at to null on success', async () => {
      const user = makeUser();
      (prisma.users.findUnique as jest.Mock)
        .mockResolvedValueOnce({ id: user.id })
        .mockResolvedValueOnce(null);

      (prisma.users.update as jest.Mock).mockResolvedValue(user);

      await service.updatePhone(user.id, { phone: '+201012345678' });

      expect(prisma.users.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ phone_verified_at: null }),
        }),
      );
    });

    it('emits UserPhoneChangedEvent', async () => {
      const user = makeUser();
      (prisma.users.findUnique as jest.Mock)
        .mockResolvedValueOnce({ id: user.id })
        .mockResolvedValueOnce(null);

      (prisma.users.update as jest.Mock).mockResolvedValue(user);

      await service.updatePhone(user.id, { phone: '+201012345678' });

      expect(emitter.emit).toHaveBeenCalledWith(
        UserPhoneChangedEvent.EVENT_NAME,
        expect.any(UserPhoneChangedEvent),
      );
    });
  });

  // ── updateProfilePicture ──────────────────────────────────────────────────

  describe('updateProfilePicture', () => {
    it('updates and emits UserProfilePictureUpdatedEvent', async () => {
      const url = 'https://cdn.example.com/avatar.jpg';
      const user = makeUser({ profile_picture_url: url });

      (prisma.users.findUnique as jest.Mock).mockResolvedValue({ id: user.id });
      (prisma.users.update as jest.Mock).mockResolvedValue(user);

      await service.updateProfilePicture(user.id, { url });

      expect(emitter.emit).toHaveBeenCalledWith(
        UserProfilePictureUpdatedEvent.EVENT_NAME,
        expect.objectContaining({ newUrl: url }),
      );
    });
  });
});
