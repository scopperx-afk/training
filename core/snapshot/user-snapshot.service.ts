import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  UserSnapshotDocument,
  UserSnapshotHydratedDocument,
} from './user-snapshot.schema';
import {
  EducationCreatedPayload,
  EducationDeletedPayload,
  EducationUpdatedPayload,
  UserAccountStatusChangedPayload,
  UserCreatedPayload,
  UserEmailChangedPayload,
  UserEmailVerifiedPayload,
  UserPhoneChangedPayload,
  UserPhoneVerifiedPayload,
  UserProfilePictureUpdatedPayload,
  UserProfileUpdatedPayload,
  UserRankChangedPayload,
  UserSuspendedPayload,
  WorkCreatedPayload,
  WorkDeletedPayload,
  WorkUpdatedPayload,
} from './snapshot.events';
import { UserSnapshot } from './user-snapshot.interface';

const MONGO_MODEL_TOKEN = 'UserSnapshotDocument';

@Injectable()
export class UserSnapshotService {
  private readonly logger = new Logger(UserSnapshotService.name);

  constructor(
    @InjectModel(MONGO_MODEL_TOKEN)
    private readonly userSnapshotModel: Model<UserSnapshotDocument>,
  ) {}

  // ─── Helpers ───────────────────────────────────────────────────────────────

  private now(): Date {
    return new Date();
  }

  /**
   * Builds a Mongo update object with a single merged $set + $inc.
   * Replaces the old versionIncrement() spread pattern that caused TS2783
   * ($set specified more than once in the same object literal).
   */
  private buildUpdate(
    setFields: Record<string, unknown>,
  ): Record<string, unknown> {
    return {
      $set: { ...setFields, syncedAt: this.now() },
      $inc: { version: 1 },
    };
  }

  // ─── Create ────────────────────────────────────────────────────────────────

  async createSnapshot(payload: UserCreatedPayload): Promise<void> {
    const now = this.now();

    await this.userSnapshotModel.create({
      userId: payload.userId,
      username: payload.username,
      slug: payload.slug,
      firstName: payload.firstName,
      lastName: payload.lastName,
      email: payload.email,
      phone: payload.phone ?? null,
      rankId: payload.rankId,
      rankName: payload.rankName ?? null,
      rankIconUrl: payload.rankIconUrl ?? null,
      accountStatusId: payload.accountStatusId,
      accountStatusName: payload.accountStatusName ?? null,
      isActive: payload.accountStatusId === 1,
      isSuspended: false,
      syncedAt: now,
      version: 0,
    });

    this.logger.log(`[Snapshot] Created for user ${payload.userId}`);
  }

  // ─── Upsert (used by bulk/recovery sync) ──────────────────────────────────

  async upsertSnapshot(
    data: Partial<UserSnapshot> & { userId: string },
  ): Promise<void> {
    const now = this.now();
    await this.userSnapshotModel.findOneAndUpdate(
      { userId: data.userId },
      {
        $set: { ...data, syncedAt: now, updatedAt: now },
        $inc: { version: 1 },
        $setOnInsert: { createdAt: now, version: 0 },
      },
      { upsert: true, new: true },
    );
  }

  // ─── Profile ───────────────────────────────────────────────────────────────

  async updateProfile(payload: UserProfileUpdatedPayload): Promise<void> {
    const fields: Record<string, unknown> = {};

    if (payload.firstName !== undefined) fields.firstName = payload.firstName;
    if (payload.lastName !== undefined) fields.lastName = payload.lastName;
    if (payload.shortBio !== undefined) fields.shortBio = payload.shortBio;
    if (payload.gender !== undefined) fields.gender = payload.gender;
    if (payload.dateOfBirth !== undefined)
      fields.dateOfBirth = payload.dateOfBirth;
    if (payload.nationalityId !== undefined)
      fields.nationalityId = payload.nationalityId;
    if (payload.slug !== undefined) fields.slug = payload.slug;

    await this.findAndUpdate(payload.userId, this.buildUpdate(fields));
  }

  // ─── Email ─────────────────────────────────────────────────────────────────

  async updateEmail(payload: UserEmailChangedPayload): Promise<void> {
    await this.findAndUpdate(
      payload.userId,
      this.buildUpdate({
        email: payload.newEmail,
        emailVerifiedAt: payload.emailVerifiedAt,
      }),
    );
  }

  async markEmailVerified(payload: UserEmailVerifiedPayload): Promise<void> {
    await this.findAndUpdate(
      payload.userId,
      this.buildUpdate({ emailVerifiedAt: payload.emailVerifiedAt }),
    );
  }

  // ─── Phone ─────────────────────────────────────────────────────────────────

  async updatePhone(payload: UserPhoneChangedPayload): Promise<void> {
    await this.findAndUpdate(
      payload.userId,
      this.buildUpdate({
        phone: payload.newPhone,
        phoneVerifiedAt: payload.phoneVerifiedAt,
      }),
    );
  }

  async markPhoneVerified(payload: UserPhoneVerifiedPayload): Promise<void> {
    await this.findAndUpdate(
      payload.userId,
      this.buildUpdate({ phoneVerifiedAt: payload.phoneVerifiedAt }),
    );
  }

  // ─── Profile Picture ───────────────────────────────────────────────────────

  async updateProfilePicture(
    payload: UserProfilePictureUpdatedPayload,
  ): Promise<void> {
    await this.findAndUpdate(
      payload.userId,
      this.buildUpdate({ profilePictureUrl: payload.profilePictureUrl }),
    );
  }

  // ─── Account Status ────────────────────────────────────────────────────────

  async updateAccountStatus(
    payload: UserAccountStatusChangedPayload,
  ): Promise<void> {
    await this.findAndUpdate(
      payload.userId,
      this.buildUpdate({
        accountStatusId: payload.accountStatusId,
        accountStatusName: payload.accountStatusName,
        isActive: payload.isActive,
      }),
    );
  }

  async suspend(payload: UserSuspendedPayload): Promise<void> {
    await this.findAndUpdate(
      payload.userId,
      this.buildUpdate({ isSuspended: true }),
    );
  }

  async unsuspend(payload: { userId: string }): Promise<void> {
    await this.findAndUpdate(
      payload.userId,
      this.buildUpdate({ isSuspended: false }),
    );
  }

  // ─── Rank ──────────────────────────────────────────────────────────────────

  async updateRank(payload: UserRankChangedPayload): Promise<void> {
    await this.findAndUpdate(
      payload.userId,
      this.buildUpdate({
        rankId: payload.rankId,
        rankName: payload.rankName,
        rankIconUrl: payload.rankIconUrl,
      }),
    );
  }

  // ─── Work Experience ───────────────────────────────────────────────────────

  async addWork(payload: WorkCreatedPayload): Promise<void> {
    await this.findAndUpdate(payload.userId, {
      $push: { workExperiences: payload.work },
      $set: { syncedAt: this.now() },
      $inc: { version: 1 },
    });
  }

  async updateWork(payload: WorkUpdatedPayload): Promise<void> {
    const { id, ...rest } = payload.work;
    const setFields: Record<string, unknown> = { syncedAt: this.now() };

    Object.entries(rest).forEach(([k, v]) => {
      setFields[`workExperiences.$.${k}`] = v;
    });

    await this.userSnapshotModel.findOneAndUpdate(
      { userId: payload.userId, 'workExperiences.id': id },
      { $set: setFields, $inc: { version: 1 } },
    );
  }

  async deleteWork(payload: WorkDeletedPayload): Promise<void> {
    await this.findAndUpdate(payload.userId, {
      $pull: { workExperiences: { id: payload.workId } },
      $set: { syncedAt: this.now() },
      $inc: { version: 1 },
    });
  }

  // ─── Education ─────────────────────────────────────────────────────────────

  async addEducation(payload: EducationCreatedPayload): Promise<void> {
    await this.findAndUpdate(payload.userId, {
      $push: { educations: payload.education },
      $set: { syncedAt: this.now() },
      $inc: { version: 1 },
    });
  }

  async updateEducation(payload: EducationUpdatedPayload): Promise<void> {
    const { id, ...rest } = payload.education;
    const setFields: Record<string, unknown> = { syncedAt: this.now() };

    Object.entries(rest).forEach(([k, v]) => {
      setFields[`educations.$.${k}`] = v;
    });

    await this.userSnapshotModel.findOneAndUpdate(
      { userId: payload.userId, 'educations.id': id },
      { $set: setFields, $inc: { version: 1 } },
    );
  }

  async deleteEducation(payload: EducationDeletedPayload): Promise<void> {
    await this.findAndUpdate(payload.userId, {
      $pull: { educations: { id: payload.educationId } },
      $set: { syncedAt: this.now() },
      $inc: { version: 1 },
    });
  }

  // ─── Internal helpers ──────────────────────────────────────────────────────

  private async findAndUpdate(
    userId: string,
    update: Record<string, unknown>,
  ): Promise<UserSnapshotHydratedDocument | null> {
    const doc = await this.userSnapshotModel.findOneAndUpdate(
      { userId },
      update,
      { new: true },
    );

    if (!doc) {
      this.logger.warn(
        `[Snapshot] findAndUpdate — document not found for userId=${userId}`,
      );
    }

    return doc;
  }

  // ─── Queries (used by reader + recovery) ──────────────────────────────────

  async findRawById(userId: string): Promise<UserSnapshot | null> {
    const doc = await this.userSnapshotModel
      .findOne({ userId })
      .lean<UserSnapshot>()
      .exec();
    return doc ?? null;
  }

  async findRawByUsername(username: string): Promise<UserSnapshot | null> {
    const doc = await this.userSnapshotModel
      .findOne({ username })
      .lean<UserSnapshot>()
      .exec();
    return doc ?? null;
  }

  async findRawByEmail(email: string): Promise<UserSnapshot | null> {
    const doc = await this.userSnapshotModel
      .findOne({ email })
      .lean<UserSnapshot>()
      .exec();
    return doc ?? null;
  }

  async findRawManyByIds(userIds: string[]): Promise<UserSnapshot[]> {
    return this.userSnapshotModel
      .find({ userId: { $in: userIds } })
      .lean<UserSnapshot[]>()
      .exec();
  }

  async existsRawById(userId: string): Promise<boolean> {
    const count = await this.userSnapshotModel.countDocuments({ userId });
    return count > 0;
  }
}
