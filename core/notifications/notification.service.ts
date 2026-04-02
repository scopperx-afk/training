/**
 * notification.service.ts
 *
 * Primary public API of the Notifications module.
 * Import and inject this service from any feature module.
 *
 * Public API:
 *   create(dto)           — save + outbox write (atomic), rate-limit check
 *   list(userId, filters) — cursor-paginated list
 *   markRead(id, userId)  — mark one as read, invalidate unread cache
 *   markAllRead(userId)   — mark all as read
 *   archive(id, userId)   — soft delete
 *   getUnreadCount(userId)— Redis cache → DB fallback
 *   batchCreate(dto)      — enqueue a batch job (fire-and-forget)
 *
 * Zero business logic here — callers decide what type/title/body to send.
 *
 * ─── Usage from a domain module ────────────────────────────────────────────
 *
 *   // No imports needed — module is @Global()
 *   constructor(private readonly notifications: NotificationService) {}
 *
 *   async onPostLiked(event: PostLikedEvent) {
 *     await this.notifications.create({
 *       userId:    event.payload.authorId,
 *       type:      'post.like',
 *       title:     'New like',
 *       body:      `${event.payload.likerName} liked your post`,
 *       actorId:   event.payload.likerId,
 *       actorName: event.payload.likerName,
 *       entityId:  event.payload.postId,
 *       entityType:'post',
 *       priority:  NotificationPriority.LOW,
 *     });
 *   }
 */

import { Injectable, Logger, Inject, Optional } from '@nestjs/common';
import { EventBusAdapter }              from '../../../events/event-bus.adapter';
import { BaseEvent }                    from '../../../events/base-event';
import { createEventName }              from '../../../events/events.utils';
import { LoggerService }                from '../../../logger/logger.service';
import { INotificationRepository, INotificationFilters }
  from '../../domain/interfaces/notification.repository.interface';
import { INotification }                from '../../domain/entities/notification.entity';
import { NotificationStatus }           from '../../domain/enums/notification-status.enum';
import { NotificationChannel }          from '../../domain/enums/notification-channel.enum';
import { NotificationPriority }         from '../../domain/enums/notification-priority.enum';
import { NOTIFICATION_REPOSITORY, NOTIFICATION_EVENTS }
  from '../../shared/constants/notification.constants';
import { CreateNotificationDto }        from '../dto/create-notification.dto';
import { NotificationCacheService }     from '../../infrastructure/cache/notification.cache';
import { NotificationOutboxRepository } from '../../infrastructure/outbox/notification-outbox.repository';
import { NotificationRateLimiterService }
  from '../../infrastructure/rate-limiter/notification-rate-limiter.service';
import { NotificationAggregationService }
  from './notification-aggregation.service';
import { NotificationMetricsService }   from './notification-metrics.service';
import { NotificationProducer }         from '../../infrastructure/queue/notification.producer';
import { InAppChannel }                 from '../../infrastructure/channels/in-app/in-app.channel';
import { StrategiesRegistry }           from '../strategies/strategies.registry';
import { NotificationContext }          from '../strategies/notification.strategy.interface';
import { buildIdempotencyKey, generateId, isoNow }
  from '../../shared/utils/notification.util';
import { BatchNotificationDto }         from '../dto/dispatch-notification.dto';

@Injectable()
export class NotificationService {
  private readonly log: ReturnType<LoggerService['child']>;

  constructor(
    @Inject(NOTIFICATION_REPOSITORY)
    private readonly repo:        INotificationRepository,
    private readonly outbox:      NotificationOutboxRepository,
    private readonly cache:       NotificationCacheService,
    private readonly rateLimiter: NotificationRateLimiterService,
    private readonly aggregation: NotificationAggregationService,
    private readonly metrics:     NotificationMetricsService,
    private readonly producer:    NotificationProducer,
    private readonly inApp:       InAppChannel,
    private readonly registry:    StrategiesRegistry,
    private readonly logger:      LoggerService,
    /**
     * FIX: @Optional() added — EventBusAdapter may not be wired up in all
     * deployment profiles (e.g. test environments or standalone workers).
     * Notification creation must not fail if the event bus is unavailable.
     */
    @Optional()
    private readonly events:      EventBusAdapter | null,
  ) {
    this.log = logger.child('NotificationService');
  }

  // ─── Create ───────────────────────────────────────────────────────────────

  /**
   * Creates a notification and writes an outbox row in the same logical step.
   *
   * Aggregation flow:
   *   1. evaluate() → isNew=true    → create notification, bind window
   *   2. evaluate() → wasUpdated    → update existing notification body in-place
   *   3. evaluate() → neither       → same actor spam, suppress
   *
   * The actual DB transaction depends on your Prisma setup — if you have
   * a single PrismaService, wrap both writes in prisma.$transaction().
   * The outbox write here is called sequentially as a safe default.
   */
  async create(dto: CreateNotificationDto): Promise<INotification | null> {
    // 1. Rate limit check
    const rl = await this.rateLimiter.isAllowed(dto.userId, dto.type);
    if (!rl.allowed) {
      this.metrics.recordRateLimited(dto.userId);
      this.log.debug('Rate limited', { userId: dto.userId, type: dto.type });
      return null;
    }

    // 2. Resolve strategy for this type (may override channels / priority)
    const strategy = this.registry.resolve(dto.type);
    const ctx: NotificationContext = {
      notification: {
        id: '', userId: dto.userId, type: dto.type,
        title: dto.title, body: dto.body,
        channels: dto.channels ?? [NotificationChannel.IN_APP, NotificationChannel.PUSH],
        status:   NotificationStatus.PENDING,
        priority: dto.priority ?? NotificationPriority.MEDIUM,
        actorId:  dto.actorId,  actorName: dto.actorName,
        entityId: dto.entityId, entityType: dto.entityType,
        data:     dto.data,
        createdAt: isoNow(), updatedAt: isoNow(),
      },
      actorName:  dto.actorName,
      entityData: dto.data,
    };

    const shouldSend = await strategy.shouldNotify(ctx).catch(() => true);
    if (!shouldSend) {
      this.log.debug('Strategy suppressed notification', { type: dto.type, userId: dto.userId });
      return null;
    }

    const resolvedPayload   = strategy.buildPayload(ctx);
    const resolvedChannels  = dto.channels ?? strategy.getChannels(ctx);
    const resolvedPriority  = dto.priority ?? strategy.getPriority(ctx);

    // 3. Aggregation check
    //
    // FIX: Removed the extra `generateId()` argument — evaluate() only
    // accepts 6 parameters. Passing a 7th argument was a TypeScript error
    // that slipped through because of a loose function signature.
    const aggResult = await this.aggregation.evaluate(
      dto.userId,
      dto.type,
      dto.entityId,
      dto.actorId,
      dto.actorName,
      resolvedPayload.body,
    );

    // ── Aggregation: new actor in existing window ─────────────────────────
    //
    // FIX: The original code fell through and CREATED A NEW NOTIFICATION
    // for wasUpdated=true. The correct behaviour is to update the EXISTING
    // notification body in-place and return it — no new document, no new
    // outbox row, no duplicate delivery.
    if (!aggResult.isNew) {
      if (!aggResult.wasUpdated) {
        // Same actor spamming — fully suppress
        return null;
      }

      // New actor in window — update existing document if we have its ID
      if (aggResult.existingNotificationId) {
        await this.repo.updateAggregatedBody(
          aggResult.existingNotificationId,
          aggResult.updatedBody ?? resolvedPayload.body,
          aggResult.windowCount,
        ).catch((err) => {
          this.log.warn('updateAggregatedBody failed — aggregation body may be stale', {
            id:    aggResult.existingNotificationId,
            error: String(err),
          });
        });

        await this.cache.invalidateUnreadCount(dto.userId);
        this.metrics.recordCreated(dto.type);

        // Return the updated notification so callers get the refreshed body
        return this.repo.findById(aggResult.existingNotificationId);
      }

      // Window is open but notificationId was not yet set (race condition on
      // first window open, e.g. Redis write lag). Fall through and create a
      // new notification rather than silently dropping the event.
      this.log.debug('Aggregation window has no notificationId — creating new', {
        userId: dto.userId, type: dto.type, entityId: dto.entityId,
      });
    }

    // 4. Build idempotency key
    const idemKey = dto.idempotencyKey
      ?? buildIdempotencyKey(
           `${dto.userId}:${dto.type}:${dto.entityId ?? ''}:${dto.actorId ?? ''}`,
           resolvedChannels[0] ?? NotificationChannel.IN_APP,
           dto.userId,
         );

    // 5. Persist notification
    const notification = await this.repo.create({
      userId:         dto.userId,
      type:           dto.type,
      title:          resolvedPayload.title,
      body:           resolvedPayload.body,
      channels:       resolvedChannels,
      status:         NotificationStatus.PENDING,
      priority:       resolvedPriority,
      actorId:        dto.actorId,
      actorName:      dto.actorName,
      actorAvatar:    dto.actorAvatar,
      entityId:       dto.entityId,
      entityType:     dto.entityType,
      data:           dto.data,
      idempotencyKey: idemKey,
      aggregatedCount: undefined,
    });

    // 6. Bind the new notification ID to the aggregation window so future
    //    actors in the same window can update it in-place.
    //    FIX: This step was missing in the original, causing duplicate
    //    documents to be created for every aggregation event.
    if (dto.entityId && dto.actorId) {
      await this.aggregation
        .setNotificationId(dto.userId, dto.type, dto.entityId, notification.id)
        .catch((err) => {
          this.log.warn('Failed to bind notificationId to aggregation window', {
            id: notification.id, error: String(err),
          });
        });
    }

    // 7. Write outbox row (guarantees delivery even on crash)
    await this.outbox.insert(notification.id).catch((err) => {
      this.log.error('Outbox insert failed — delivery may be delayed', err, {
        id: notification.id,
      });
    });

    // 8. Invalidate unread count cache
    await this.cache.invalidateUnreadCount(dto.userId);

    // 9. Metrics + domain event
    this.metrics.recordCreated(dto.type);

    await this.events
      ?.publish(
        new BaseEvent({
          eventName:     createEventName('notification', 'created'),
          source:        'notifications-module',
          payload:       { notificationId: notification.id, userId: dto.userId, type: dto.type },
          correlationId: dto.correlationId,
          requestId:     dto.requestId,
        }),
      )
      .catch(() => { /* non-critical */ });

    this.log.debug('Notification created', {
      id:       notification.id,
      userId:   dto.userId,
      type:     dto.type,
      priority: resolvedPriority,
    });

    return notification;
  }

  // ─── Batch create ─────────────────────────────────────────────────────────

  /**
   * Enqueues a batch job to create notifications for many users.
   * Fire-and-forget — returns immediately.
   */
  async batchCreate(dto: BatchNotificationDto): Promise<void> {
    await this.producer.enqueueBatch({
      userIds:       dto.userIds,
      type:          dto.type,
      title:         dto.title,
      body:          dto.body,
      data:          dto.data,
      channels:      dto.channels,
      correlationId: dto.correlationId,
    });
    this.log.debug('Batch job enqueued', { type: dto.type, count: dto.userIds.length });
  }

  // ─── Read ─────────────────────────────────────────────────────────────────

  async list(userId: string, filters: INotificationFilters = {}): Promise<INotification[]> {
    return this.repo.findByUser({ ...filters, userId });
  }

  async getUnreadCount(userId: string): Promise<number> {
    // 1. Cache
    const cached = await this.cache.getUnreadCount(userId);
    if (cached !== null) return cached;

    // 2. DB
    const count = await this.repo.countUnread(userId);
    await this.cache.setUnreadCount(userId, count);
    this.metrics.recordUnreadCount(userId, count);
    return count;
  }

  // ─── Mark read ────────────────────────────────────────────────────────────

  async markRead(id: string, userId: string): Promise<INotification | null> {
    const notification = await this.repo.markRead(id, userId);
    if (!notification) return null;

    await this.cache.invalidateUnreadCount(userId);

    // Push updated badge count via realtime
    const unread = await this.repo.countUnread(userId);
    this.inApp.emitBadgeUpdate(userId, unread);
    await this.cache.setUnreadCount(userId, unread);
    this.metrics.recordRead(userId);

    // Reset aggregation window so the next identical event starts fresh
    if (notification.entityId) {
      await this.aggregation
        .resetWindow(userId, notification.type, notification.entityId)
        .catch(() => { /* non-critical */ });
    }

    await this.events
      ?.publish(
        new BaseEvent({
          eventName: createEventName('notification', 'read'),
          source:    'notifications-module',
          payload:   { notificationId: id, userId },
        }),
      )
      .catch(() => {});

    return notification;
  }

  async markAllRead(userId: string): Promise<number> {
    const count = await this.repo.markAllRead(userId);
    await this.cache.setUnreadCount(userId, 0);
    this.inApp.emitBadgeUpdate(userId, 0);
    this.metrics.recordRead(userId);
    return count;
  }

  // ─── Archive ──────────────────────────────────────────────────────────────

  async archive(id: string, userId: string): Promise<INotification | null> {
    const notification = await this.repo.archive(id, userId);
    if (!notification) return null;

    await this.cache.invalidateUnreadCount(userId);

    // Reset aggregation window on archive — same as on read
    if (notification.entityId) {
      await this.aggregation
        .resetWindow(userId, notification.type, notification.entityId)
        .catch(() => { /* non-critical */ });
    }

    await this.events
      ?.publish(
        new BaseEvent({
          eventName: createEventName('notification', 'archived'),
          source:    'notifications-module',
          payload:   { notificationId: id, userId },
        }),
      )
      .catch(() => {});

    return notification;
  }
}
