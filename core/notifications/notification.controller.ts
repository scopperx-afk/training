/**
 * notification.controller.ts
 *
 * REST endpoints for the Notifications module.
 *
 * GET    /notifications               — paginated list
 * GET    /notifications/unread-count  — badge count
 * PATCH  /notifications/:id/read      — mark one read
 * PATCH  /notifications/read-all      — mark all read
 * DELETE /notifications/:id           — soft archive
 *
 * Auth: expects req.user set by JwtAuthGuard (WsJwtGuard equivalent for HTTP).
 * No business logic here — pure HTTP ↔ service delegation.
 */

import {
  Controller, Get, Patch, Delete, Param, Query,
  Req, HttpCode, HttpStatus, UseGuards,
} from '@nestjs/common';
import { NotificationService }     from '../application/services/notification.service';
import { INotification }           from '../domain/entities/notification.entity';
import { NotificationStatus }      from '../domain/enums/notification-status.enum';
import { AuthenticatedUser }       from './notification.controller.types';

// ─── Request/Response shapes ─────────────────────────────────────────────────

export interface ListNotificationsQuery {
  cursor?:    string;
  limit?:     string;    // string from query, parsed to number
  unreadOnly?: string;   // 'true' | 'false'
  type?:      string;
}

export interface NotificationListResponse {
  data:        INotification[];
  nextCursor:  string | null;
  total:       number;
}

// ─── Controller ───────────────────────────────────────────────────────────────

@Controller('notifications')
export class NotificationController {
  constructor(private readonly service: NotificationService) {}

  // GET /notifications
  @Get()
  async list(
    @Req()   req:   { user: AuthenticatedUser },
    @Query() query: ListNotificationsQuery,
  ): Promise<NotificationListResponse> {
    const limit = Math.min(parseInt(query.limit ?? '20', 10), 100);

    const notifications = await this.service.list(req.user.userId, {
      cursor:     query.cursor,
      limit:      limit + 1,   // fetch one extra to detect next page
      unreadOnly: query.unreadOnly === 'true',
      type:       query.type,
    });

    const hasMore    = notifications.length > limit;
    const items      = hasMore ? notifications.slice(0, limit) : notifications;
    const nextCursor = hasMore ? (items[items.length - 1]?.id ?? null) : null;

    return {
      data:       items,
      nextCursor,
      total:      items.length,
    };
  }

  // GET /notifications/unread-count
  @Get('unread-count')
  async unreadCount(
    @Req() req: { user: AuthenticatedUser },
  ): Promise<{ count: number }> {
    const count = await this.service.getUnreadCount(req.user.userId);
    return { count };
  }

  // PATCH /notifications/read-all
  @Patch('read-all')
  @HttpCode(HttpStatus.OK)
  async markAllRead(
    @Req() req: { user: AuthenticatedUser },
  ): Promise<{ updated: number }> {
    const updated = await this.service.markAllRead(req.user.userId);
    return { updated };
  }

  // PATCH /notifications/:id/read
  @Patch(':id/read')
  @HttpCode(HttpStatus.OK)
  async markRead(
    @Req()          req: { user: AuthenticatedUser },
    @Param('id') id:    string,
  ): Promise<INotification | null> {
    return this.service.markRead(id, req.user.userId);
  }

  // DELETE /notifications/:id
  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  async archive(
    @Req()          req: { user: AuthenticatedUser },
    @Param('id') id:    string,
  ): Promise<INotification | null> {
    return this.service.archive(id, req.user.userId);
  }
}
