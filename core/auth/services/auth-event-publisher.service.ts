import { Injectable } from '@nestjs/common';
import { EventsService } from '../../../infrastructures/events';
import { LoggerService } from '../../../infrastructures/logger';
import {
  UserRegisteredEvent,
  UserRegisteredPayload,
  UserLoggedInEvent,
  UserLoggedInPayload,
  UserLoggedOutEvent,
  UserLoggedOutPayload,
  PasswordChangedEvent,
  PasswordChangedPayload,
  PasswordResetEvent,
  PasswordResetPayload,
  PhoneVerifiedEvent,
  PhoneVerifiedPayload,
  AccountLockedEvent,
  AccountLockedPayload,
  AccountUnlockedEvent,
  AccountUnlockedPayload,
  SessionRevokedEvent,
  SessionRevokedPayload,
  AppleLinkedEvent,
  AppleLinkedPayload,
} from '../events/auth.events';

@Injectable()
export class AuthEventPublisher {
  private readonly log: ReturnType<LoggerService['child']>;

  constructor(
    private readonly events: EventsService,
    private readonly logger: LoggerService,
  ) {
    this.log = logger.child('AuthEventPublisher');
  }

  async userRegistered(payload: UserRegisteredPayload): Promise<void> {
    await this.publish(new UserRegisteredEvent(payload, payload.userId));
  }

  async userLoggedIn(payload: UserLoggedInPayload): Promise<void> {
    await this.publish(new UserLoggedInEvent(payload));
  }

  async userLoggedOut(payload: UserLoggedOutPayload): Promise<void> {
    await this.publish(new UserLoggedOutEvent(payload));
  }

  async passwordChanged(payload: PasswordChangedPayload): Promise<void> {
    await this.publish(new PasswordChangedEvent(payload));
  }

  async passwordReset(payload: PasswordResetPayload): Promise<void> {
    await this.publish(new PasswordResetEvent(payload));
  }

  async phoneVerified(payload: PhoneVerifiedPayload): Promise<void> {
    await this.publish(new PhoneVerifiedEvent(payload));
  }

  async accountLocked(payload: AccountLockedPayload): Promise<void> {
    await this.publish(new AccountLockedEvent(payload));
  }

  async accountUnlocked(payload: AccountUnlockedPayload): Promise<void> {
    await this.publish(new AccountUnlockedEvent(payload));
  }

  async sessionRevoked(payload: SessionRevokedPayload): Promise<void> {
    await this.publish(new SessionRevokedEvent(payload));
  }

  async appleLinked(payload: AppleLinkedPayload): Promise<void> {
    await this.publish(new AppleLinkedEvent(payload));
  }

  private async publish(event: any): Promise<void> {
    try {
      await this.events.publishAsync(event);
    } catch (err) {
      // Never let event publishing break the main flow
      this.log.error('Failed to publish auth event', err, {
        eventName: event.eventName,
      });
    }
  }
}
