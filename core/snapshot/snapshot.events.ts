// ─── Event Names ──────────────────────────────────────────────────────────────
export const USER_EVENTS = {
  CREATED: 'user.created',
  PROFILE_UPDATED: 'user.profile.updated',
  EMAIL_CHANGED: 'user.email.changed',
  PHONE_CHANGED: 'user.phone.changed',
  PROFILE_PICTURE_UPDATED: 'user.profile-picture.updated',
  ACCOUNT_STATUS_CHANGED: 'user.account-status.changed',
  RANK_CHANGED: 'user.rank.changed',
  EMAIL_VERIFIED: 'user.email.verified',
  PHONE_VERIFIED: 'user.phone.verified',
  SUSPENDED: 'user.suspended',
  UNSUSPENDED: 'user.unsuspended',

  WORK_CREATED: 'user.work.created',
  WORK_UPDATED: 'user.work.updated',
  WORK_DELETED: 'user.work.deleted',

  EDUCATION_CREATED: 'user.education.created',
  EDUCATION_UPDATED: 'user.education.updated',
  EDUCATION_DELETED: 'user.education.deleted',
} as const;

// ─── Base ─────────────────────────────────────────────────────────────────────
export interface BaseUserEvent {
  userId: string;
  occurredAt: Date;
  correlationId?: string;
}

// ─── User Created ─────────────────────────────────────────────────────────────
export interface UserCreatedPayload extends BaseUserEvent {
  username: string;
  slug: string;
  firstName: string;
  lastName: string;
  email: string;
  phone?: string | null;
  rankId: number;
  rankName?: string | null;
  rankIconUrl?: string | null;
  accountStatusId: number;
  accountStatusName?: string | null;
}

// ─── Profile Updated ──────────────────────────────────────────────────────────
export interface UserProfileUpdatedPayload extends BaseUserEvent {
  firstName?: string;
  lastName?: string;
  shortBio?: string | null;
  gender?: string | null;
  dateOfBirth?: Date | null;
  nationalityId?: number | null;
  slug?: string;
}

// ─── Email Changed ────────────────────────────────────────────────────────────
export interface UserEmailChangedPayload extends BaseUserEvent {
  newEmail: string;
  emailVerifiedAt: Date | null;
}

// ─── Phone Changed ────────────────────────────────────────────────────────────
export interface UserPhoneChangedPayload extends BaseUserEvent {
  newPhone: string | null;
  phoneVerifiedAt: Date | null;
}

// ─── Profile Picture Updated ──────────────────────────────────────────────────
export interface UserProfilePictureUpdatedPayload extends BaseUserEvent {
  profilePictureUrl: string | null;
}

// ─── Account Status ───────────────────────────────────────────────────────────
export interface UserAccountStatusChangedPayload extends BaseUserEvent {
  accountStatusId: number;
  accountStatusName: string | null;
  isActive: boolean;
}

// ─── Rank ─────────────────────────────────────────────────────────────────────
export interface UserRankChangedPayload extends BaseUserEvent {
  rankId: number;
  rankName: string | null;
  rankIconUrl: string | null;
}

// ─── Email / Phone Verified ───────────────────────────────────────────────────
export interface UserEmailVerifiedPayload extends BaseUserEvent {
  emailVerifiedAt: Date;
}

export interface UserPhoneVerifiedPayload extends BaseUserEvent {
  phoneVerifiedAt: Date;
}

// ─── Suspended / Unsuspended ──────────────────────────────────────────────────
export interface UserSuspendedPayload extends BaseUserEvent {
  reason?: string;
}

export interface UserUnsuspendedPayload extends BaseUserEvent {}

// ─── Work Experience ──────────────────────────────────────────────────────────
export interface WorkCreatedPayload extends BaseUserEvent {
  work: {
    id: string;
    companyName: string;
    position: string;
    startDate: Date | null;
    endDate: Date | null;
    description: string | null;
  };
}

export interface WorkUpdatedPayload extends BaseUserEvent {
  work: {
    id: string;
    companyName?: string;
    position?: string;
    startDate?: Date | null;
    endDate?: Date | null;
    description?: string | null;
  };
}

export interface WorkDeletedPayload extends BaseUserEvent {
  workId: string;
}

// ─── Education ────────────────────────────────────────────────────────────────
export interface EducationCreatedPayload extends BaseUserEvent {
  education: {
    id: string;
    universityName: string;
    degree: string;
    fieldOfStudy: string;
    startDate: Date | null;
    endDate: Date | null;
    description: string | null;
  };
}

export interface EducationUpdatedPayload extends BaseUserEvent {
  education: {
    id: string;
    universityName?: string;
    degree?: string;
    fieldOfStudy?: string;
    startDate?: Date | null;
    endDate?: Date | null;
    description?: string | null;
  };
}

export interface EducationDeletedPayload extends BaseUserEvent {
  educationId: string;
}
