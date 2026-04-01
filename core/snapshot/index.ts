// Module
export { SnapshotModule } from './snapshot.module';

// DI Token
export { USER_READER } from './snapshot.constants';

// Interfaces
export type { IUserReader } from './user-reader.interface';
export type {
  UserSnapshot,
  EducationSnapshot,
  WorkSnapshot,
} from './user-snapshot.interface';

// Events (for other modules that emit)
export { USER_EVENTS } from './snapshot.events';
export type {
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

// Services (exported for recovery / admin use)
export { UserSnapshotRecoveryService } from './user-snapshot-recovery.service';
