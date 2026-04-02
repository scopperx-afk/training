/**
 * notification-metrics.service.ts
 *
 * All metrics emitted by the Notifications module go through this service.
 * Wraps MetricsAdapter (Prometheus / StatsD / Noop) from the metrics module.
 *
 * Metrics exposed:
 *   notification_created_total        { type, channel }
 *   notification_sent_total           { channel, provider? }
 *   notification_failed_total         { channel, reason }
 *   notification_rate_limited_total   { userId }
 *   notification_duplicate_skipped    { channel }
 *   notification_delivery_latency_ms  { channel }
 *   notification_queue_enqueued       { priority }
 *   notification_unread_count         { userId }  ← gauge, set on read/create
 */

import { Injectable, Optional, Logger } from '@nestjs/common';
import { MetricsAdapter }               from '../../../metrics/metrics.adapter';
import { LoggerService }                from '../../../logger/logger.service';

@Injectable()
export class NotificationMetricsService {
  private readonly log: ReturnType<LoggerService['child']> | null;

  constructor(
    @Optional() private readonly metrics: MetricsAdapter | null,
    @Optional() logger: LoggerService | null,
  ) {
    this.log = logger?.child('NotificationMetrics') ?? null;
  }

  recordCreated(type: string): void {
    this.metrics?.increment('notification.created', 1, { type });
  }

  recordSent(channel: string, provider?: string): void {
    const labels: Record<string, string> = { channel };
    if (provider) labels['provider'] = provider;
    this.metrics?.increment('notification.sent', 1, labels);
  }

  recordFailed(channel: string, reason: string): void {
    this.metrics?.increment('notification.failed', 1, { channel, reason });
    this.log?.warn('Notification delivery failed', { channel, reason });
  }

  recordRateLimited(userId: string): void {
    this.metrics?.increment('notification.rate_limited', 1, { userId });
    this.log?.warn('Notification rate limited', { userId });
  }

  recordDuplicateSkipped(channel: string): void {
    this.metrics?.increment('notification.duplicate_skipped', 1, { channel });
  }

  recordDeliveryLatency(channel: string, durationMs: number): void {
    this.metrics?.timing('notification.delivery_latency_ms', durationMs, { channel });
  }

  recordQueueEnqueued(priority: string): void {
    this.metrics?.increment('notification.queue_enqueued', 1, { priority });
  }

  recordUnreadCount(userId: string, count: number): void {
    this.metrics?.gauge('notification.unread_count', count, { userId });
  }

  recordRead(userId: string): void {
    this.metrics?.increment('notification.read', 1, { userId });
  }
}
