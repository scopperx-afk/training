// src/users/constants/user-jobs.constants.ts

/**
 * Job queue names and typed payloads for the users domain.
 * Consumed by the NotificationsModule (not yet built).
 */

export const USER_QUEUE_JOBS = {
  WELCOME: 'users.welcome',
  EMAIL_VERIFICATION: 'users.email.verification',
  PHONE_VERIFICATION: 'users.phone.verification',
} as const;

export type UserJobName =
  (typeof USER_QUEUE_JOBS)[keyof typeof USER_QUEUE_JOBS];

export interface WelcomeJobPayload {
  userId: string;
  email: string;
  firstName: string;
}

export interface EmailVerificationJobPayload {
  userId: string;
  newEmail: string;
}

export interface PhoneVerificationJobPayload {
  userId: string;
  phone: string;
}
