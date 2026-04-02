/**
 * notification-aggregation.service.ts
 *
 * Smart aggregation: collapses repeated notifications of the same type
 * on the same entity within a 30-second window.
 *
 * Example:
 *   50 users like post-123 within 30s
 *   → instead of 50 notifications, the recipient sees:
 *     "Ahmed and 49 others liked your post"
 *
 * Algorithm:
 *   1. On create: look up aggregation window in Redis
 *      - Window missing  → create it, proceed with normal notification
 *      - Window exists   → increment count, update body, suppress new notification
 *   2. Window TTL = 30s (AGGREGATION TTL from constants)
 *      - After TTL expires, the next event opens a new window
 *
 * The original notification (first in window) is updated in place —
 * its body changes from "Ahmed liked your post" to "Ahmed and 49 others…"
 * This keeps the notification list clean for the recipient.
 *
 * Aggregation key: (userId, type, entityId)
 * — notifications on different entities are always separate.
 */

import { Injectable, Inject, Optional, Logger } from '@nestjs/common';
import { INotificationRepository }
  from '../../domain/interfaces/notification.repository.interface';
import { NOTIFICATION_REPOSITORY }
  from '../../shared/constants/notification.constants';
import { NotificationCacheService, AggregationWindow }
  from '../../infrastructure/cache/notification.cache';
import { formatAggregatedBody, isoNow }
  from '../../shared/utils/notification.util';

export interface AggregationResult {
  /** true = new notification should be persisted and delivered */
  isNew:          boolean;
  /** true = existing notification was updated in place */
  wasUpdated:     boolean;
  /** Notification ID to update (set when wasUpdated=true) */
  existingId?:    string;
  /** Updated body string (set when wasUpdated=true) */
  updatedBody?:   string;
  /** Total count in this window */
  windowCount:    number;
}

@Injectable()
export class NotificationAggregationService {
  private readonly logger = new Logger(NotificationAggregationService.name);

  constructor(
    private readonly cache: NotificationCacheService,

    @Optional()
    @Inject(NOTIFICATION_REPOSITORY)
    private readonly repo: INotificationRepository | null,
  ) {}

  /**
   * Called before saving a new notification.
   * Returns whether to proceed with creating a new notification or
   * to update an existing one in the current window.
   */
  async evaluate(
    userId:         string,
    type:           string,
    entityId:       string | undefined,
    actorId:        string | undefined,
    actorName:      string | undefined,
    bodyAction:     string,            // e.g. "liked your post"
    notificationId: string,            // ID of the new notification
  ): Promise<AggregationResult> {
    // Only aggregate when entityId is present
    if (!entityId || !actorId) {
      return { isNew: true, wasUpdated: false, windowCount: 1 };
    }

    const window = await this.cache.getAggregationWindow(userId, type, entityId);

    if (!window) {
      // First event — open a new window
      const newWindow: AggregationWindow = {
        firstActorId:   actorId,
        firstActorName: actorName ?? 'Someone',
        count:          1,
        startedAt:      isoNow(),
      };
      await this.cache.setAggregationWindow(userId, type, entityId, newWindow);
      return { isNew: true, wasUpdated: false, windowCount: 1 };
    }

    // Same actor sending again in the window — skip entirely
    if (window.firstActorId === actorId) {
      return { isNew: false, wasUpdated: false, windowCount: window.count };
    }

    // New actor — increment count and update the first notification's body
    const newCount     = window.count + 1;
    const updatedBody  = formatAggregatedBody(window.firstActorName, newCount, bodyAction);

    const updatedWindow: AggregationWindow = { ...window, count: newCount };
    await this.cache.setAggregationWindow(userId, type, entityId, updatedWindow);

    this.logger.debug(
      `Aggregating: user=${userId} type=${type} entity=${entityId} count=${newCount}`,
    );

    return {
      isNew:       false,
      wasUpdated:  true,
      updatedBody,
      windowCount: newCount,
    };
  }

  /**
   * Resets the aggregation window for a (userId, type, entityId) triple.
   * Call when the user reads or archives the notification.
   */
  async resetWindow(
    userId:   string,
    type:     string,
    entityId: string,
  ): Promise<void> {
    await this.cache.deleteAggregationWindow(userId, type, entityId);
  }
}
