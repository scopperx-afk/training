// src/users/users.service.ts
import { Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { PrismaExceptionMapper } from '../../prisma/prisma-exception.mapper';
import { normalizeEmail } from '../sanitize.helper';
import { USER_ME_SELECT, USER_SAFE_SELECT } from '../users.constants';
import { UpdateProfileDto } from '../dto/update-profile.dto';
import { UpdateEmailDto } from '../dto/update-email.dto';
import { UpdatePhoneDto } from '../dto/update-phone.dto';
import { UpdateProfilePictureDto } from '../dto/update-profile-picture.dto';
import { UserCacheService } from '../services/user-cache.service';
import { UserQueueService } from '../services/user-queue.service';
import { UserEventPublisher } from '../services/user-event-publisher.service';
import { UsersMetrics } from '../users.metrics';
import { UserExceptions } from '../users.errors';
import {
  UserCreatedEvent,
  UserEmailChangedEvent,
  UserPhoneChangedEvent,
  UserProfilePictureUpdatedEvent,
  UserProfileUpdatedEvent,
} from '../user.events';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface CreateUserData {
  firstName: string;
  lastName: string;
  username: string;
  slug: string;
  email: string;
  passwordHash: string;
}

// ─── Service ─────────────────────────────────────────────────────────────────

@Injectable()
export class UsersService {
  private readonly fallbackLogger = new Logger(UsersService.name);

  private get log() {
    return this.appLogger ?? this.fallbackLogger;
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: UserCacheService,
    private readonly queue: UserQueueService,
    private readonly publisher: UserEventPublisher,
    private readonly metrics: UsersMetrics,
    @Optional()
    private readonly appLogger: Logger,
  ) {}

  // ── Reads ──────────────────────────────────────────────────────────────────

  async getMe(userId: string) {
    const cached = await this.cache.getMeProfile(userId);
    if (cached) {
      this.metrics.recordCacheHit('me');
      return cached;
    }

    this.metrics.recordCacheMiss('me');

    const user = await this.prisma.users.findUnique({
      where: { id: userId },
      select: USER_ME_SELECT,
    });

    if (!user) throw UserExceptions.notFound(userId);

    void this.cache.setMeProfile(userId, user);
    return user;
  }

  async getUserById(userId: string) {
    const cached = await this.cache.getSafeProfile(userId);
    if (cached) {
      this.metrics.recordCacheHit('safe');
      return cached;
    }

    this.metrics.recordCacheMiss('safe');

    const user = await this.prisma.users.findUnique({
      where: { id: userId },
      select: USER_SAFE_SELECT,
    });

    if (!user) throw UserExceptions.notFound(userId);

    void this.cache.setSafeProfile(userId, user);
    return user;
  }

  async getUserByEmail(email: string) {
    const normalized = normalizeEmail(email);

    const cached = await this.cache.getByEmail(normalized);
    if (cached) {
      this.metrics.recordCacheHit('byEmail');
      return cached;
    }

    this.metrics.recordCacheMiss('byEmail');

    const user = await this.prisma.users.findUnique({
      where: { email: normalized },
      select: USER_SAFE_SELECT,
    });

    if (!user) throw UserExceptions.notFound();

    void this.cache.setByEmail(normalized, user);
    return user;
  }

  async getUserByUsername(username: string) {
    const cached = await this.cache.getByUsername(username);
    if (cached) {
      this.metrics.recordCacheHit('byUsername');
      return cached;
    }

    this.metrics.recordCacheMiss('byUsername');

    const user = await this.prisma.users.findUnique({
      where: { username },
      select: USER_SAFE_SELECT,
    });

    if (!user) throw UserExceptions.notFound();

    void this.cache.setByUsername(username, user);
    return user;
  }

  // ── Writes ─────────────────────────────────────────────────────────────────

  async createUser(data: CreateUserData) {
    try {
      const user = await this.prisma.users.create({
        data: {
          first_name: data.firstName,
          last_name: data.lastName,
          username: data.username,
          slug: data.slug,
          email: normalizeEmail(data.email),
          password_hash: data.passwordHash,
        },
        select: USER_SAFE_SELECT,
      });

      this.log.log?.(`User created id=${user.id} username=${user.username}`);
      this.metrics.recordUserCreated();

      await this.publisher.publish(
        new UserCreatedEvent(user.id, user.email, user.username),
      );

      void this.queue.enqueueWelcome({
        userId: user.id,
        email: user.email,
        firstName: user.first_name,
      });

      return user;
    } catch (err) {
      throw PrismaExceptionMapper.toHttpException(err);
    }
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    await this.assertExists(userId);

    const changedFields: string[] = [];
    const data: Record<string, unknown> = { edited_at: new Date() };

    if (dto.firstName !== undefined) {
      data['first_name'] = dto.firstName;
      changedFields.push('firstName');
    }
    if (dto.lastName !== undefined) {
      data['last_name'] = dto.lastName;
      changedFields.push('lastName');
    }
    if (dto.shortBio !== undefined) {
      data['short_bio'] = dto.shortBio;
      changedFields.push('shortBio');
    }
    if (dto.dateOfBirth !== undefined) {
      data['date_of_birth'] = new Date(dto.dateOfBirth);
      changedFields.push('dateOfBirth');
    }
    if (dto.gender !== undefined) {
      data['gender'] = dto.gender;
      changedFields.push('gender');
    }
    if (dto.nationalityId !== undefined) {
      data['nationality_id'] = dto.nationalityId;
      changedFields.push('nationalityId');
    }

    if (changedFields.length === 0) {
      return this.getUserById(userId);
    }

    try {
      const user = await this.prisma.users.update({
        where: { id: userId },
        data,
        select: USER_SAFE_SELECT,
      });

      this.log.log?.(
        `Profile updated user=${userId} fields=[${changedFields.join(', ')}]`,
      );
      this.metrics.recordProfileUpdated();

      await this.cache.invalidateUser(userId);
      await this.publisher.publish(
        new UserProfileUpdatedEvent(userId, changedFields),
      );

      return user;
    } catch (err) {
      throw PrismaExceptionMapper.toHttpException(err);
    }
  }

  async updateEmail(userId: string, dto: UpdateEmailDto) {
    const currentUser = await this.assertExistsAndGet(userId);

    const conflict = await this.prisma.users.findUnique({
      where: { email: dto.email },
      select: { id: true },
    });

    if (conflict && conflict.id !== userId) {
      throw UserExceptions.emailTaken(dto.email);
    }

    try {
      const user = await this.prisma.users.update({
        where: { id: userId },
        data: {
          email: dto.email,
          email_verified_at: null,
          edited_at: new Date(),
        },
        select: USER_SAFE_SELECT,
      });

      this.log.log?.(`Email updated user=${userId}`);
      this.metrics.recordEmailChanged();

      await this.cache.invalidateUser(
        userId,
        currentUser.email,
        currentUser.username,
      );
      await this.cache.setByEmail(dto.email, user);

      await this.publisher.publish(
        new UserEmailChangedEvent(userId, dto.email),
      );

      void this.queue.enqueueEmailVerification({ userId, newEmail: dto.email });

      return user;
    } catch (err) {
      throw PrismaExceptionMapper.toHttpException(err);
    }
  }

  async updatePhone(userId: string, dto: UpdatePhoneDto) {
    await this.assertExists(userId);

    const conflict = await this.prisma.users.findUnique({
      where: { phone: dto.phone },
      select: { id: true },
    });

    if (conflict && conflict.id !== userId) {
      throw UserExceptions.phoneTaken();
    }

    try {
      const user = await this.prisma.users.update({
        where: { id: userId },
        data: {
          phone: dto.phone,
          phone_verified_at: null,
          edited_at: new Date(),
        },
        select: USER_SAFE_SELECT,
      });

      this.log.log?.(`Phone updated user=${userId}`);
      this.metrics.recordPhoneChanged();

      await this.cache.invalidateUser(userId);
      await this.publisher.publish(new UserPhoneChangedEvent(userId));
      void this.queue.enqueuePhoneVerification({ userId, phone: dto.phone });

      return user;
    } catch (err) {
      throw PrismaExceptionMapper.toHttpException(err);
    }
  }

  async updateProfilePicture(userId: string, dto: UpdateProfilePictureDto) {
    await this.assertExists(userId);

    try {
      const user = await this.prisma.users.update({
        where: { id: userId },
        data: { profile_picture_url: dto.url, edited_at: new Date() },
        select: USER_SAFE_SELECT,
      });

      this.log.log?.(`Profile picture updated user=${userId}`);
      this.metrics.recordProfilePictureUpdated();

      await this.cache.invalidateUser(userId);
      await this.publisher.publish(
        new UserProfilePictureUpdatedEvent(userId, dto.url),
      );

      return user;
    } catch (err) {
      throw PrismaExceptionMapper.toHttpException(err);
    }
  }

  // ── Private ────────────────────────────────────────────────────────────────

  private async assertExists(userId: string): Promise<void> {
    const row = await this.prisma.users.findUnique({
      where: { id: userId },
      select: { id: true },
    });

    if (!row) throw UserExceptions.notFound(userId);
  }

  private async assertExistsAndGet(userId: string) {
    const row = await this.prisma.users.findUnique({
      where: { id: userId },
      select: { id: true, email: true, username: true },
    });

    if (!row) throw UserExceptions.notFound(userId);
    return row;
  }
}
