/**
 * notification.controller.ts
 *
 * REST endpoints for the Notifications module.
 *
 * GET    /notifications               — cursor-paginated list
 * GET    /notifications/unread-count  — badge count
 * PATCH  /notifications/read-all      — mark all read
 * PATCH  /notifications/:id/read      — mark one read
 * DELETE /notifications/:id           — soft archive
 *
 * Auth:    JwtAuthGuard applied at controller level — all endpoints require
 *          a valid JWT. req.user is set by the guard before the handler runs.
 *
 * FIX: The original controller had no @UseGuards() decorator — every endpoint
 * was publicly accessible without authentication.
 *
 * Route ordering:
 *   /unread-count and /read-all are declared BEFORE /:id so that NestJS
 *   resolves them as literal routes rather than matching `:id = "unread-count"`.
 */

import {
  Controller, Get, Patch, Delete, Param, Query,
  Req, HttpCode, HttpStatus, UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard }              from '../../../auth/guards/jwt-auth.guard';
import { NotificationService }       from '../application/services/notification.service';
import { INotification }             from '../domain/entities/notification.entity';
import { NotificationRepository }    from '../infrastructure/persistence/notification.repository';
import { AuthenticatedRequest }      from './notification.controller.types';

// ─── Request/Response shapes ─────────────────────────────────────────────────

export interface ListNotificationsQuery {
  /** Opaque cursor returned by the previous page response. */
  cursor?:     string;
  /** Page size: 1–100, default 20. */
  limit?:      string;
  unreadOnly?: string;   // 'true' | 'false'
  type?:       string;
}

export interface NotificationListResponse {
  data:       INotification[];
  /**
   * Opaque cursor to pass as `cursor` in the next request.
   * null when there are no more pages.
   *
   * FIX: Previous `nextCursor` was the raw document _id (UUID v4) which
   * is not time-ordered. Now it is an opaque compound cursor from
   * NotificationRepository.encodeCursor() encoding (createdAt, id).
   */
  nextCursor: string | null;
  /** Number of items in this page (not the total across all pages). */
  count:      number;
}

// ─── Controller ───────────────────────────────────────────────────────────────

/**
 * FIX: @UseGuards(JwtAuthGuard) added.
 * Original: no guard → all endpoints publicly accessible.
 */
@UseGuards(JwtAuthGuard)
@Controller('notifications')
export class NotificationController {
  constructor(private readonly service: NotificationService) {}

  // GET /notifications
  @Get()
  async list(
    @Req()   req:   AuthenticatedRequest,
    @Query() query: ListNotificationsQuery,
  ): Promise<NotificationListResponse> {
    const limit = Math.min(Math.max(parseInt(query.limit ?? '20', 10) || 20, 1), 100);

    // Fetch one extra item to determine whether a next page exists
    const notifications = await this.service.list(req.user.userId, {
      cursor:     query.cursor,
      limit:      limit + 1,
      unreadOnly: query.unreadOnly === 'true',
      type:       query.type,
    });

    const hasMore    = notifications.length > limit;
    const items      = hasMore ? notifications.slice(0, limit) : notifications;

    // Encode the compound cursor from the last item on this page
    const lastItem   = items[items.length - 1];
    const nextCursor = hasMore && lastItem
      ? NotificationRepository.encodeCursor(lastItem)
      : null;

    return {
      data:       items,
      nextCursor,
      count:      items.length,
    };
  }

  // GET /notifications/unread-count
  // NOTE: must be declared before /:id to avoid matching "unread-count" as an id
  @Get('unread-count')
  async unreadCount(
    @Req() req: AuthenticatedRequest,
  ): Promise<{ count: number }> {
    const count = await this.service.getUnreadCount(req.user.userId);
    return { count };
  }

  // PATCH /notifications/read-all
  // NOTE: must be declared before /:id/read to avoid route conflicts
  @Patch('read-all')
  @HttpCode(HttpStatus.OK)
  async markAllRead(
    @Req() req: AuthenticatedRequest,
  ): Promise<{ updated: number }> {
    const updated = await this.service.markAllRead(req.user.userId);
    return { updated };
  }

  // PATCH /notifications/:id/read
  @Patch(':id/read')
  @HttpCode(HttpStatus.OK)
  async markRead(
    @Req()       req: AuthenticatedRequest,
    @Param('id') id:  string,
  ): Promise<INotification | null> {
    return this.service.markRead(id, req.user.userId);
  }

  // DELETE /notifications/:id
  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  async archive(
    @Req()       req: AuthenticatedRequest,
    @Param('id') id:  string,
  ): Promise<INotification | null> {
    return this.service.archive(id, req.user.userId);
  }
}
