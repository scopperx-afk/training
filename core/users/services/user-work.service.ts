// src/users/work/user-work.service.ts
import { Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { PrismaExceptionMapper } from '../../prisma/prisma-exception.mapper';
import {
  NOT_DELETED,
  WORK_OWNERSHIP_SELECT,
  WORK_SAFE_SELECT,
} from '../users.constants';
import { ResourceOwnershipHelper } from '../resource-ownership.helper';
import { UserEventPublisher } from '../services/user-event-publisher.service';
import {
  buildPaginatedResult,
  PaginationParams,
  toPrismaSkipTake,
} from '../pagination.interface';
import { CreateWorkDto } from '../dto/create-work.dto';
import { UpdateWorkDto } from '../dto/update-work.dto';
import {
  UserWorkCreatedEvent,
  UserWorkDeletedEvent,
  UserWorkUpdatedEvent,
} from '../user.events';

@Injectable()
export class UserWorkService {
  private readonly fallbackLogger = new Logger(UserWorkService.name);

  private get log() {
    return this.appLogger ?? this.fallbackLogger;
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly publisher: UserEventPublisher,
    @Optional()
    private readonly appLogger: Logger,
  ) {}
  // ── Reads ──────────────────────────────────────────────────────────────────

  async listWork(userId: string, params: PaginationParams) {
    const { skip, take } = toPrismaSkipTake(params);

    const [data, total] = await this.prisma.$transaction([
      this.prisma.work_experiences.findMany({
        where: { user_id: userId, ...NOT_DELETED },
        select: WORK_SAFE_SELECT,
        orderBy: { start_date: 'desc' },
        skip,
        take,
      }),
      this.prisma.work_experiences.count({
        where: { user_id: userId, ...NOT_DELETED },
      }),
    ]);

    this.log.debug?.(
      `Listed work for user=${userId} page=${params.page} total=${total}`,
    );

    return buildPaginatedResult(data, total, params);
  }

  async getWork(userId: string, workId: string) {
    const record = await this.prisma.work_experiences.findUnique({
      where: { id: workId },
      select: { ...WORK_SAFE_SELECT },
    });

    ResourceOwnershipHelper.assertAccessible(record, userId, 'Work experience');

    const { ...safe } = record!;
    return safe;
  }

  // ── Writes ─────────────────────────────────────────────────────────────────

  async createWork(userId: string, dto: CreateWorkDto) {
    try {
      const record = await this.prisma.work_experiences.create({
        data: {
          user_id: userId,
          company_name: dto.companyName,
          position: dto.position,
          start_date: new Date(dto.startDate),
          end_date: dto.endDate ? new Date(dto.endDate) : null,
          description: dto.description ?? null,
        },
        select: WORK_SAFE_SELECT,
      });

      this.log.log?.(`Work created id=${record.id} user=${userId}`);

      await this.publisher.publish(new UserWorkCreatedEvent(userId, record.id));

      return record;
    } catch (err) {
      throw PrismaExceptionMapper.toHttpException(err);
    }
  }

  async updateWork(userId: string, workId: string, dto: UpdateWorkDto) {
    await this.assertOwned(userId, workId);

    const data: Record<string, unknown> = { updated_at: new Date() };

    if (dto.companyName !== undefined) data['company_name'] = dto.companyName;
    if (dto.position !== undefined) data['position'] = dto.position;
    if (dto.location !== undefined) data['location'] = dto.location;
    if (dto.startDate !== undefined)
      data['start_date'] = new Date(dto.startDate);
    if (dto.endDate !== undefined) data['end_date'] = new Date(dto.endDate);
    if (dto.isCurrent !== undefined) data['is_current'] = dto.isCurrent;
    if (dto.description !== undefined) data['description'] = dto.description;

    try {
      const record = await this.prisma.work_experiences.update({
        where: { id: workId },
        data,
        select: WORK_SAFE_SELECT,
      });

      this.log.log?.(`Work updated id=${workId} user=${userId}`);

      await this.publisher.publish(new UserWorkUpdatedEvent(userId, workId));

      return record;
    } catch (err) {
      throw PrismaExceptionMapper.toHttpException(err);
    }
  }

  async deleteWork(userId: string, workId: string): Promise<void> {
    await this.assertOwned(userId, workId);

    try {
      await this.prisma.work_experiences.delete({
        where: { id: workId },
      });

      this.log.log?.(`Work deleted id=${workId} user=${userId}`);

      await this.publisher.publish(new UserWorkDeletedEvent(userId, workId));
    } catch (err) {
      throw PrismaExceptionMapper.toHttpException(err);
    }
  }
  // ── Private ────────────────────────────────────────────────────────────────

  private async assertOwned(userId: string, workId: string): Promise<void> {
    const record = await this.prisma.work_experiences.findUnique({
      where: { id: workId },
      select: WORK_OWNERSHIP_SELECT,
    });

    ResourceOwnershipHelper.assertAccessible(record, userId, 'Work experience');
  }
}
