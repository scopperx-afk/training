// src/users/education/user-education.service.ts
import { Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { PrismaExceptionMapper } from '../../prisma/prisma-exception.mapper';
import {
  EDUCATION_OWNERSHIP_SELECT,
  EDUCATION_SAFE_SELECT,
} from '../users.constants';
import { ResourceOwnershipHelper } from '../resource-ownership.helper';
import { UserEventPublisher } from '../services/user-event-publisher.service';
import {
  buildPaginatedResult,
  PaginationParams,
  toPrismaSkipTake,
} from '../pagination.interface';
import { CreateEducationDto } from '../dto/create-education.dto';
import { UpdateEducationDto } from '../dto/update-education.dto';
import {
  UserEducationCreatedEvent,
  UserEducationDeletedEvent,
  UserEducationUpdatedEvent,
} from '../user.events';

@Injectable()
export class UserEducationService {
  private readonly fallbackLogger = new Logger(UserEducationService.name);

  private get log() {
    return this.logger ?? this.fallbackLogger;
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly publisher: UserEventPublisher,
    @Optional() private readonly logger?: Logger,
  ) {}

  // ── Reads ──────────────────────────────────────────────────────────────────

  async listEducations(userId: string, params: PaginationParams) {
    const { skip, take } = toPrismaSkipTake(params);

    const [data, total] = await this.prisma.$transaction([
      this.prisma.educations.findMany({
        where: { user_id: userId }, // ← إذا كان NOT_DELETED = {}، يمكنك وضعه هنا أو حذفه
        select: EDUCATION_SAFE_SELECT,
        orderBy: { start_date: 'desc' },
        skip,
        take,
      }),
      this.prisma.educations.count({
        where: { user_id: userId }, // ← نفس الشيء
      }),
    ]);

    this.log.debug?.(
      `Listed educations for user=${userId} page=${params.page} total=${total}`,
    );

    return buildPaginatedResult(data, total, params);
  }

  async getEducation(userId: string, educationId: string) {
    const record = await this.prisma.educations.findUnique({
      where: { id: educationId },
      select: EDUCATION_SAFE_SELECT,
    });

    ResourceOwnershipHelper.assertAccessible(
      record,
      userId,
      'Education record',
    );

    return record; // لا حاجة لتدمير الكائن
  }

  // ── Writes ─────────────────────────────────────────────────────────────────

  async createEducation(userId: string, dto: CreateEducationDto) {
    try {
      const record = await this.prisma.educations.create({
        data: {
          user_id: userId,
          university_name: dto.universityName,
          degree: dto.degree,
          field_of_study: dto.fieldOfStudy,
          start_date: dto.startDate ? new Date(dto.startDate) : null,
          end_date: dto.endDate ? new Date(dto.endDate) : null,
          description: dto.description ?? null,
        },
        select: EDUCATION_SAFE_SELECT,
      });

      this.log.log?.(`Education created id=${record.id} user=${userId}`);

      await this.publisher.publish(
        new UserEducationCreatedEvent(userId, record.id),
      );

      return record;
    } catch (err) {
      throw PrismaExceptionMapper.toHttpException(err);
    }
  }

  async updateEducation(
    userId: string,
    educationId: string,
    dto: UpdateEducationDto,
  ) {
    await this.assertOwned(userId, educationId);

    const data: Record<string, unknown> = { updated_at: new Date() };

    if (dto.universityName !== undefined)
      data['university_name'] = dto.universityName;
    if (dto.degree !== undefined) data['degree'] = dto.degree;
    if (dto.fieldOfStudy !== undefined)
      data['field_of_study'] = dto.fieldOfStudy;
    if (dto.startDate !== undefined)
      data['start_date'] = new Date(dto.startDate);
    if (dto.endDate !== undefined) data['end_date'] = new Date(dto.endDate);
    if (dto.description !== undefined) data['description'] = dto.description;

    try {
      const record = await this.prisma.educations.update({
        where: { id: educationId },
        data,
        select: EDUCATION_SAFE_SELECT,
      });

      this.log.log?.(`Education updated id=${educationId} user=${userId}`);

      await this.publisher.publish(
        new UserEducationUpdatedEvent(userId, educationId),
      );

      return record;
    } catch (err) {
      throw PrismaExceptionMapper.toHttpException(err);
    }
  }

  async deleteEducation(userId: string, educationId: string): Promise<void> {
    await this.assertOwned(userId, educationId);

    try {
      await this.prisma.educations.delete({
        where: { id: educationId },
      });

      this.log.log?.(`Education deleted id=${educationId} user=${userId}`); // ← غيرت الرسالة

      await this.publisher.publish(
        new UserEducationDeletedEvent(userId, educationId),
      );
    } catch (err) {
      throw PrismaExceptionMapper.toHttpException(err);
    }
  }

  // ── Private ────────────────────────────────────────────────────────────────

  private async assertOwned(
    userId: string,
    educationId: string,
  ): Promise<void> {
    const record = await this.prisma.educations.findUnique({
      where: { id: educationId },
      select: EDUCATION_OWNERSHIP_SELECT,
    });

    ResourceOwnershipHelper.assertAccessible(
      record,
      userId,
      'Education record',
    );
  }
}
