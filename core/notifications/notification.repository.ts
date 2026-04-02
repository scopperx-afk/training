/**
 * notification.repository.ts
 *
 * Prisma-backed implementation of INotificationRepository.
 * Soft-delete via archivedAt. Cursor pagination — no OFFSET.
 */

import { Injectable, Logger } from '@nestjs/common';
import {
  INotificationRepository,
  INotificationFilters,
} from '../../domain/interfaces/notification.repository.interface';
import { INotification }       from '../../domain/entities/notification.entity';
import { NotificationStatus }  from '../../domain/enums/notification-status.enum';
import { NotificationChannel } from '../../domain/enums/notification-channel.enum';
import { NotificationPriority } from '../../domain/enums/notification-priority.enum';
import { isoNow, generateId } from '../../shared/utils/notification.util';

/**
 * Minimal Prisma surface — typed locally so we don't import PrismaClient
 * at the infrastructure boundary. The consumer passes in the full PrismaService.
 */
interface PrismaNotification {
  id:                string;
  user_id:           string;
  type:              string;
  title:             string;
  body:              string;
  channels:          string[];
  status:            string;
  priority:          string;
  actor_id?:         string | null;
  actor_name?:       string | null;
  actor_avatar?:     string | null;
  entity_id?:        string | null;
  entity_type?:      string | null;
  data?:             Record<string, unknown> | null;
  idempotency_key?:  string | null;
  aggregated_count?: number | null;
  read_at?:          Date | null;
  archived_at?:      Date | null;
  created_at:        Date;
  updated_at:        Date;
}

interface PrismaDelegate {
  create(args: { data: object }): Promise<PrismaNotification>;
  findUnique(args: { where: object }): Promise<PrismaNotification | null>;
  findMany(args: { where: object; orderBy?: object; take?: number; cursor?: object; skip?: number }): Promise<PrismaNotification[]>;
  count(args: { where: object }): Promise<number>;
  update(args: { where: object; data: object }): Promise<PrismaNotification>;
  updateMany(args: { where: object; data: object }): Promise<{ count: number }>;
}

interface PrismaService {
  notifications: PrismaDelegate;
}

export const PRISMA_SERVICE_TOKEN = 'PRISMA_SERVICE';

@Injectable()
export class NotificationRepository implements INotificationRepository {
  private readonly logger = new Logger(NotificationRepository.name);
  private readonly prisma: PrismaDelegate;

  constructor(prismaService: PrismaService) {
    this.prisma = prismaService.notifications;
  }

  async create(
    data: Omit<INotification, 'id' | 'createdAt' | 'updatedAt'>,
  ): Promise<INotification> {
    const record = await this.prisma.create({
      data: {
        id:               generateId(),
        user_id:          data.userId,
        type:             data.type,
        title:            data.title,
        body:             data.body,
        channels:         data.channels,
        status:           data.status,
        priority:         data.priority,
        actor_id:         data.actorId,
        actor_name:       data.actorName,
        actor_avatar:     data.actorAvatar,
        entity_id:        data.entityId,
        entity_type:      data.entityType,
        data:             data.data,
        idempotency_key:  data.idempotencyKey,
        aggregated_count: data.aggregatedCount,
        created_at:       new Date(),
        updated_at:       new Date(),
      },
    });
    return this.toEntity(record);
  }

  async findById(id: string): Promise<INotification | null> {
    const record = await this.prisma.findUnique({ where: { id } });
    return record ? this.toEntity(record) : null;
  }

  async findByUser(filters: INotificationFilters): Promise<INotification[]> {
    const where: Record<string, unknown> = {
      user_id:     filters.userId,
      archived_at: null,   // exclude archived (soft-deleted)
    };

    if (filters.type)        where['type']   = filters.type;
    if (filters.status)      where['status'] = filters.status;
    if (filters.unreadOnly)  where['read_at'] = null;

    const queryArgs: Record<string, unknown> = {
      where,
      orderBy: { created_at: 'desc' },
      take:    filters.limit ?? 20,
    };

    // Cursor pagination — NO OFFSET
    if (filters.cursor) {
      queryArgs['cursor'] = { id: filters.cursor };
      queryArgs['skip']   = 1;   // skip the cursor row itself
    }

    const records = await this.prisma.findMany(queryArgs as Parameters<PrismaDelegate['findMany']>[0]);
    return records.map((r) => this.toEntity(r));
  }

  async countUnread(userId: string): Promise<number> {
    return this.prisma.count({
      where: { user_id: userId, read_at: null, archived_at: null },
    });
  }

  async markRead(id: string, userId: string): Promise<INotification | null> {
    try {
      const record = await this.prisma.update({
        where: { id, user_id: userId } as object,
        data:  { read_at: new Date(), updated_at: new Date() },
      });
      return this.toEntity(record);
    } catch {
      return null;   // not found or not owned by user
    }
  }

  async markAllRead(userId: string): Promise<number> {
    const result = await this.prisma.updateMany({
      where: { user_id: userId, read_at: null, archived_at: null },
      data:  { read_at: new Date(), updated_at: new Date() },
    });
    return result.count;
  }

  async archive(id: string, userId: string): Promise<INotification | null> {
    try {
      const record = await this.prisma.update({
        where: { id, user_id: userId } as object,
        data:  { archived_at: new Date(), updated_at: new Date() },
      });
      return this.toEntity(record);
    } catch {
      return null;
    }
  }

  async updateStatus(id: string, status: NotificationStatus): Promise<void> {
    await this.prisma.update({
      where: { id },
      data:  { status, updated_at: new Date() },
    });
  }

  // ─── Mapper ───────────────────────────────────────────────────────────────

  private toEntity(r: PrismaNotification): INotification {
    return {
      id:               r.id,
      userId:           r.user_id,
      type:             r.type,
      title:            r.title,
      body:             r.body,
      channels:         r.channels as NotificationChannel[],
      status:           r.status as NotificationStatus,
      priority:         r.priority as NotificationPriority,
      actorId:          r.actor_id ?? undefined,
      actorName:        r.actor_name ?? undefined,
      actorAvatar:      r.actor_avatar ?? undefined,
      entityId:         r.entity_id ?? undefined,
      entityType:       r.entity_type ?? undefined,
      data:             r.data ?? undefined,
      idempotencyKey:   r.idempotency_key ?? undefined,
      aggregatedCount:  r.aggregated_count ?? undefined,
      readAt:           r.read_at?.toISOString(),
      archivedAt:       r.archived_at?.toISOString(),
      createdAt:        r.created_at.toISOString(),
      updatedAt:        r.updated_at.toISOString(),
    };
  }
}
