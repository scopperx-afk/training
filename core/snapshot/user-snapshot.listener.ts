import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { UserSnapshotService } from './user-snapshot.service';
import { USER_EVENTS } from './snapshot.events';
import type {
  UserCreatedPayload,
  UserProfileUpdatedPayload,
  UserEmailChangedPayload,
  UserPhoneChangedPayload,
  UserProfilePictureUpdatedPayload,
  UserAccountStatusChangedPayload,
  UserRankChangedPayload,
  UserEmailVerifiedPayload,
  UserPhoneVerifiedPayload,
  UserSuspendedPayload,
  UserUnsuspendedPayload,
  WorkCreatedPayload,
  WorkUpdatedPayload,
  WorkDeletedPayload,
  EducationCreatedPayload,
  EducationUpdatedPayload,
  EducationDeletedPayload,
} from './snapshot.events';
import { Inject } from '@nestjs/common';
import {
  buildSnapshotCacheKey,
  buildUserCacheTag,
  SNAPSHOT_MAX_RETRY_ATTEMPTS,
  SNAPSHOT_RETRY_DELAY_MS,
} from './snapshot.constants';

export const CACHE_SERVICE = 'CacheService';

@Injectable()
export class UserSnapshotListener {
  private readonly logger = new Logger(UserSnapshotListener.name);

  constructor(
    private readonly snapshotService: UserSnapshotService,
    @Inject(CACHE_SERVICE) private readonly cacheService: any,
  ) {}

  // ─── Helpers ────────────────────────────────────────────────────────────────

  /**
   * Wraps a handler with retry logic (exponential backoff).
   * On exhaustion it logs an error — the DLQ / recovery sync will pick it up.
   */
  private async withRetry<T>(
    event: string,
    userId: string,
    fn: () => Promise<T>,
  ): Promise<void> {
    let attempt = 0;

    while (attempt < SNAPSHOT_MAX_RETRY_ATTEMPTS) {
      try {
        await fn();
        await this.invalidateUserCache(userId);
        return;
      } catch (err: any) {
        attempt++;
        this.logger.warn(
          `[Listener] ${event} attempt ${attempt}/${SNAPSHOT_MAX_RETRY_ATTEMPTS} failed for userId=${userId}: ${err.message}`,
        );

        if (attempt >= SNAPSHOT_MAX_RETRY_ATTEMPTS) {
          this.logger.error(
            `[Listener] ${event} exhausted retries for userId=${userId}. Will be healed by recovery sync.`,
            err.stack,
          );
          return;
        }

        await sleep(SNAPSHOT_RETRY_DELAY_MS * 2 ** (attempt - 1));
      }
    }
  }

  private async invalidateUserCache(userId: string): Promise<void> {
    try {
      await this.cacheService.invalidateByTag(buildUserCacheTag(userId));
    } catch (err: any) {
      // Cache invalidation failure must never block the sync
      this.logger.warn(
        `[Listener] Cache invalidation failed for userId=${userId}: ${err.message}`,
      );
    }
  }

  // ─── User Created ──────────────────────────────────────────────────────────

  @OnEvent(USER_EVENTS.CREATED, { async: true })
  async handleUserCreated(payload: UserCreatedPayload): Promise<void> {
    await this.withRetry(USER_EVENTS.CREATED, payload.userId, () =>
      this.snapshotService.createSnapshot(payload),
    );
  }

  // ─── Profile Updated ────────────────────────────────────────────────────────

  @OnEvent(USER_EVENTS.PROFILE_UPDATED, { async: true })
  async handleProfileUpdated(
    payload: UserProfileUpdatedPayload,
  ): Promise<void> {
    await this.withRetry(USER_EVENTS.PROFILE_UPDATED, payload.userId, () =>
      this.snapshotService.updateProfile(payload),
    );
  }

  // ─── Email Changed ──────────────────────────────────────────────────────────

  @OnEvent(USER_EVENTS.EMAIL_CHANGED, { async: true })
  async handleEmailChanged(payload: UserEmailChangedPayload): Promise<void> {
    await this.withRetry(USER_EVENTS.EMAIL_CHANGED, payload.userId, () =>
      this.snapshotService.updateEmail(payload),
    );
  }

  // ─── Email Verified ─────────────────────────────────────────────────────────

  @OnEvent(USER_EVENTS.EMAIL_VERIFIED, { async: true })
  async handleEmailVerified(payload: UserEmailVerifiedPayload): Promise<void> {
    await this.withRetry(USER_EVENTS.EMAIL_VERIFIED, payload.userId, () =>
      this.snapshotService.markEmailVerified(payload),
    );
  }

  // ─── Phone Changed ──────────────────────────────────────────────────────────

  @OnEvent(USER_EVENTS.PHONE_CHANGED, { async: true })
  async handlePhoneChanged(payload: UserPhoneChangedPayload): Promise<void> {
    await this.withRetry(USER_EVENTS.PHONE_CHANGED, payload.userId, () =>
      this.snapshotService.updatePhone(payload),
    );
  }

  // ─── Phone Verified ─────────────────────────────────────────────────────────

  @OnEvent(USER_EVENTS.PHONE_VERIFIED, { async: true })
  async handlePhoneVerified(payload: UserPhoneVerifiedPayload): Promise<void> {
    await this.withRetry(USER_EVENTS.PHONE_VERIFIED, payload.userId, () =>
      this.snapshotService.markPhoneVerified(payload),
    );
  }

  // ─── Profile Picture ────────────────────────────────────────────────────────

  @OnEvent(USER_EVENTS.PROFILE_PICTURE_UPDATED, { async: true })
  async handleProfilePictureUpdated(
    payload: UserProfilePictureUpdatedPayload,
  ): Promise<void> {
    await this.withRetry(
      USER_EVENTS.PROFILE_PICTURE_UPDATED,
      payload.userId,
      () => this.snapshotService.updateProfilePicture(payload),
    );
  }

  // ─── Account Status ─────────────────────────────────────────────────────────

  @OnEvent(USER_EVENTS.ACCOUNT_STATUS_CHANGED, { async: true })
  async handleAccountStatusChanged(
    payload: UserAccountStatusChangedPayload,
  ): Promise<void> {
    await this.withRetry(
      USER_EVENTS.ACCOUNT_STATUS_CHANGED,
      payload.userId,
      () => this.snapshotService.updateAccountStatus(payload),
    );
  }

  // ─── Rank Changed ────────────────────────────────────────────────────────────

  @OnEvent(USER_EVENTS.RANK_CHANGED, { async: true })
  async handleRankChanged(payload: UserRankChangedPayload): Promise<void> {
    await this.withRetry(USER_EVENTS.RANK_CHANGED, payload.userId, () =>
      this.snapshotService.updateRank(payload),
    );
  }

  // ─── Suspended / Unsuspended ─────────────────────────────────────────────────

  @OnEvent(USER_EVENTS.SUSPENDED, { async: true })
  async handleSuspended(payload: UserSuspendedPayload): Promise<void> {
    await this.withRetry(USER_EVENTS.SUSPENDED, payload.userId, () =>
      this.snapshotService.suspend(payload),
    );
  }

  @OnEvent(USER_EVENTS.UNSUSPENDED, { async: true })
  async handleUnsuspended(payload: UserUnsuspendedPayload): Promise<void> {
    await this.withRetry(USER_EVENTS.UNSUSPENDED, payload.userId, () =>
      this.snapshotService.unsuspend(payload),
    );
  }

  // ─── Work Experience ─────────────────────────────────────────────────────────

  @OnEvent(USER_EVENTS.WORK_CREATED, { async: true })
  async handleWorkCreated(payload: WorkCreatedPayload): Promise<void> {
    await this.withRetry(USER_EVENTS.WORK_CREATED, payload.userId, () =>
      this.snapshotService.addWork(payload),
    );
  }

  @OnEvent(USER_EVENTS.WORK_UPDATED, { async: true })
  async handleWorkUpdated(payload: WorkUpdatedPayload): Promise<void> {
    await this.withRetry(USER_EVENTS.WORK_UPDATED, payload.userId, () =>
      this.snapshotService.updateWork(payload),
    );
  }

  @OnEvent(USER_EVENTS.WORK_DELETED, { async: true })
  async handleWorkDeleted(payload: WorkDeletedPayload): Promise<void> {
    await this.withRetry(USER_EVENTS.WORK_DELETED, payload.userId, () =>
      this.snapshotService.deleteWork(payload),
    );
  }

  // ─── Education ───────────────────────────────────────────────────────────────

  @OnEvent(USER_EVENTS.EDUCATION_CREATED, { async: true })
  async handleEducationCreated(
    payload: EducationCreatedPayload,
  ): Promise<void> {
    await this.withRetry(USER_EVENTS.EDUCATION_CREATED, payload.userId, () =>
      this.snapshotService.addEducation(payload),
    );
  }

  @OnEvent(USER_EVENTS.EDUCATION_UPDATED, { async: true })
  async handleEducationUpdated(
    payload: EducationUpdatedPayload,
  ): Promise<void> {
    await this.withRetry(USER_EVENTS.EDUCATION_UPDATED, payload.userId, () =>
      this.snapshotService.updateEducation(payload),
    );
  }

  @OnEvent(USER_EVENTS.EDUCATION_DELETED, { async: true })
  async handleEducationDeleted(
    payload: EducationDeletedPayload,
  ): Promise<void> {
    await this.withRetry(USER_EVENTS.EDUCATION_DELETED, payload.userId, () =>
      this.snapshotService.deleteEducation(payload),
    );
  }
}

// ─── Util ──────────────────────────────────────────────────────────────────────

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
