/**
 * notification-aggregation.service.ts
 *
 * Smart aggregation: collapses repeated notifications of the same type
 * on the same entity within a 30-second rolling window.
 *
 * Example:
 *   50 users like post-123 within 30s →
 *   Instead of 50 separate notifications the recipient sees:
 *     "Ahmed and 49 others liked your post"
 *
 * Algorithm:
 *   1. On create: look up the aggregation window in Redis.
 *      - Window missing  → open new window, proceed with normal notification.
 *      - Window present  →
 *        a. Same actor again  → fully suppress (spam guard).
 *        b. New actor         → increment count, return updated body +
 *           the existing notificationId so the caller can update in-place.
 *   2. Window TTL = 30s (AGGREGATION_TTL from constants).
 *      After expiry, the next event opens a fresh window.
 *   3. After the caller persists the first notification, it calls
 *      setNotificationId() to record the ID in the window so subsequent
 *      actors can update that document rather than creating a new one.
 *
 * BUG FIXES vs original:
 *   1. AggregationResult now carries `existingNotificationId` when
 *      wasUpdated=true. Without it the caller had no way to know WHICH
 *      document to update, so it created a duplicate every time.
 *   2. setNotificationId() method added — called after persisting the
 *      first notification to bind the window to its document ID.
 *   3. Removed the dead `notificationId` parameter that was passed in
 *      but never stored or used in the original evaluate() call.
 *
 * Aggregation key: (userId, type, entityId).
 * Notifications on different entities are always independent.
 */

import { Injectable, Logger } from '@nestjs/common';
import { NotificationCacheService, AggregationWindow }
  from '../../infrastructure/cache/notification.cache';
import { formatAggregatedBody, isoNow }
  from '../../shared/utils/notification.util';

export interface AggregationResult {
  /** true → new notification should be created and delivered */
  isNew:        boolean;
  /** true → existing notification body was updated in-place */
  wasUpdated:   boolean;
  /** Updated body string (set when wasUpdated = true) */
  updatedBody?: string;
  /** Total actor count in this window */
  windowCount:  number;
  /**
   * ID of the existing notification to update (set when wasUpdated = true
   * AND the window already has a notificationId from setNotificationId()).
   *
   * FIX: This field was missing in the original. Without it the caller
   * created a brand-new notification on every aggregation hit instead of
   * updating the existing document in-place.
   */
  existingNotificationId?: string;
}

@Injectable()
export class NotificationAggregationService {
  private readonly logger = new Logger(NotificationAggregationService.name);

  constructor(
    private readonly cache: NotificationCacheService,
  ) {}

  /**
   * Evaluate whether to create a new notification or aggregate into an existing one.
   *
   * Call this BEFORE persisting the notification document.
   * The caller uses the returned result to decide the next action:
   *
   *   - isNew=true              → create notification, then call setNotificationId()
   *   - wasUpdated=true         → call repo.updateAggregatedBody(existingNotificationId, ...)
   *   - !isNew && !wasUpdated   → same actor spam — suppress, return null
   *
   * @param userId      - Recipient user ID
   * @param type        - Notification type (e.g. 'post.like')
   * @param entityId    - Entity being acted on (e.g. postId)
   * @param actorId     - User who triggered the event
   * @param actorName   - Display name for the aggregation string
   * @param bodyAction  - Action phrase, e.g. "liked your post"
   */
  async evaluate(
    userId:     string,
    type:       string,
    entityId:   string | undefined,
    actorId:    string | undefined,
    actorName:  string | undefined,
    bodyAction: string,
  ): Promise<AggregationResult> {
    // Aggregation requires both entityId and actorId — skip if either is absent
    if (!entityId || !actorId) {
      return { isNew: true, wasUpdated: false, windowCount: 1 };
    }

    const window = await this.cache.getAggregationWindow(userId, type, entityId);

    if (!window) {
      // First event in a new window — open it and proceed normally.
      // notificationId is NOT set here; the caller sets it after creation.
      const newWindow: AggregationWindow = {
        firstActorId:   actorId,
        firstActorName: actorName ?? 'Someone',
        count:          1,
        startedAt:      isoNow(),
      };
      await this.cache.setAggregationWindow(userId, type, entityId, newWindow);

      return { isNew: true, wasUpdated: false, windowCount: 1 };
    }

    // Same actor spamming — silently suppress without updating anything
    if (window.firstActorId === actorId) {
      return { isNew: false, wasUpdated: false, windowCount: window.count };
    }

    // New actor within an open window — increment and update the body
    const newCount    = window.count + 1;
    const updatedBody = formatAggregatedBody(window.firstActorName, newCount, bodyAction);

    const updatedWindow: AggregationWindow = { ...window, count: newCount };
    await this.cache.setAggregationWindow(userId, type, entityId, updatedWindow);

    this.logger.debug('Aggregation window updated', {
      userId,
      type,
      entityId,
      count:              newCount,
      body:               updatedBody,
      existingNotifId:    window.notificationId ?? '(not yet set)',
    });

    return {
      isNew:                    false,
      wasUpdated:               true,
      updatedBody,
      windowCount:              newCount,
      // FIX: surface the existing notificationId so the caller can update
      // the correct document rather than creating a duplicate.
      existingNotificationId:   window.notificationId,
    };
  }

  /**
   * Bind a notification document ID to an open aggregation window.
   *
   * Call this AFTER persisting the notification when isNew=true, so that
   * subsequent actors in the same window can update the existing document
   * in-place instead of creating new ones.
   *
   * FIX: This method was absent in the original implementation. Without it
   * the aggregation window never knew which document to update, causing
   * a duplicate notification to be created for every aggregation hit.
   *
   * @param userId         - Recipient user ID
   * @param type           - Notification type
   * @param entityId       - Entity ID (must match the window key)
   * @param notificationId - ID of the persisted notification document
   */
  async setNotificationId(
    userId:         string,
    type:           string,
    entityId:       string,
    notificationId: string,
  ): Promise<void> {
    const window = await this.cache.getAggregationWindow(userId, type, entityId);
    if (!window) {
      // Window may have already expired — not an error
      this.logger.debug('setNotificationId: window expired before ID could be stored', {
        userId, type, entityId, notificationId,
      });
      return;
    }
    await this.cache.setAggregationWindow(userId, type, entityId, {
      ...window,
      notificationId,
    });
  }

  /**
   * Reset the aggregation window for a (userId, type, entityId) triple.
   * Call when the user reads or archives the notification so the next
   * identical event starts a fresh notification rather than aggregating
   * into the now-read one.
   */
  async resetWindow(userId: string, type: string, entityId: string): Promise<void> {
    await this.cache.deleteAggregationWindow(userId, type, entityId);
  }
}
