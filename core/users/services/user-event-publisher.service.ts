// src/users/services/user-event-publisher.service.ts
import { Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { EventBusAdapter } from '../../../infrastructures/events/event-bus.adapter';
import {
  UserCreatedEvent,
  UserEmailChangedEvent,
  UserPhoneChangedEvent,
  UserProfilePictureUpdatedEvent,
  UserProfileUpdatedEvent,
  UserWorkCreatedEvent,
  UserWorkDeletedEvent,
  UserWorkUpdatedEvent,
  UserEducationCreatedEvent,
  UserEducationDeletedEvent,
  UserEducationUpdatedEvent,
} from '../user.events';

type AnyUserEvent =
  | UserCreatedEvent
  | UserProfileUpdatedEvent
  | UserEmailChangedEvent
  | UserPhoneChangedEvent
  | UserProfilePictureUpdatedEvent
  | UserWorkCreatedEvent
  | UserWorkUpdatedEvent
  | UserWorkDeletedEvent
  | UserEducationCreatedEvent
  | UserEducationUpdatedEvent
  | UserEducationDeletedEvent;

/**
 * UserEventPublisher
 *
 * Single entry point for publishing user domain events.
 * Dual-channel strategy:
 *
 *  1. EventEmitter2 (always) — in-process listeners (other NestJS modules
 *     in the same process, e.g. search indexing, audit log handler).
 *
 *  2. EventBusAdapter (@Optional) — cross-service bus (e.g. Mongo snapshot
 *     subscriber, feed service, analytics). Gracefully skipped when the
 *     EventBus is not wired (local/test env).
 *
 * Boundary rule: this service only publishes. It never subscribes or
 * contains business logic.
 */
@Injectable()
export class UserEventPublisher {
  private readonly logger = new Logger(UserEventPublisher.name);
  private readonly busAvailable: boolean;

  constructor(
    private readonly emitter: EventEmitter2,
    @Optional()
    private readonly eventBus: EventBusAdapter,
  ) {
    this.busAvailable = !!eventBus;

    if (!this.busAvailable) {
      this.logger.warn(
        'EventBusAdapter not available — cross-service events will be skipped. ' +
          'In-process EventEmitter2 is still active.',
      );
    }
  }

  // ── Publish ────────────────────────────────────────────────────────────────

  async publish(event: AnyUserEvent): Promise<void> {
    // 1. In-process emission — synchronous, never fails silently
    this.emitter.emit(event.eventName, event);

    // 2. Cross-service bus — fire-and-forget, failures logged but not thrown
    if (this.busAvailable) {
      try {
        await this.eventBus.publish(event as any);
      } catch (err) {
        this.logger.error(
          `EventBus publish failed for ${event.eventName}: ${String(err)}`,
          err instanceof Error ? err.stack : undefined,
        );
        // Do not rethrow — bus failure must never roll back a DB transaction
      }
    }

    this.logger.debug(`Event published: ${event.eventName}`);
  }
}
