/**
 * notification-outbox.repository.ts
 */

import { Injectable, Logger } from '@nestjs/common';
import { INotificationOutbox }     from '../../domain/entities/notification-outbox.entity';
import { generateId, isoNow }      from '../../shared/utils/notification.util';
import { OUTBOX_MAX_ATTEMPTS }     from '../../shared/constants/notification.constants';

interface PrismaOutboxDelegate {
  create(args: { data: object }): Promise<Record<string, unknown>>;
  findMany(args: object): Promise<Record<string, unknown>[]>;
  update(args: { where: object; data: object }): Promise<Record<string, unknown>>;
}

interface PrismaService { notification_outbox: PrismaOutboxDelegate }
export const PRISMA_SERVICE_TOKEN = 'PRISMA_SERVICE';

@Injectable()
export class NotificationOutboxRepository {
  private readonly db: PrismaOutboxDelegate;

  constructor(prisma: PrismaService) {
    this.db = prisma.notification_outbox;
  }

  async insert(notificationId: string): Promise<void> {
    await this.db.create({
      data: {
        id:              generateId(),
        notification_id: notificationId,
        attempts:        0,
        created_at:      new Date(),
      },
    });
  }

  async findPending(limit: number): Promise<INotificationOutbox[]> {
    const rows = await this.db.findMany({
      where:   { processed_at: null, failed_at: null, attempts: { lt: OUTBOX_MAX_ATTEMPTS } },
      orderBy: { created_at: 'asc' },
      take:    limit,
    });
    return rows.map(this.toEntity);
  }

  async markProcessed(id: string): Promise<void> {
    await this.db.update({
      where: { id },
      data:  { processed_at: new Date() },
    });
  }

  async incrementAttempt(id: string, failed: boolean): Promise<void> {
    await this.db.update({
      where: { id },
      data:  {
        attempts:  { increment: 1 },
        failed_at: failed ? new Date() : undefined,
      },
    });
  }

  private toEntity(r: Record<string, unknown>): INotificationOutbox {
    return {
      id:             r['id'] as string,
      notificationId: r['notification_id'] as string,
      attempts:       r['attempts'] as number,
      processedAt:    r['processed_at'] ? (r['processed_at'] as Date).toISOString() : undefined,
      failedAt:       r['failed_at']    ? (r['failed_at']    as Date).toISOString() : undefined,
      createdAt:      (r['created_at'] as Date).toISOString(),
    };
  }
}
