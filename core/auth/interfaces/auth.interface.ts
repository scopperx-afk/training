import { gender_enum } from '@prisma/client';
import { OtpPurpose, RegistrationStep } from '../auth.constants';

// ─── jwt-payload.interface.ts ─────────────────────────────────────────────────

export interface IJwtPayload {
  sub: string;
  type: 'access' | 'refresh';
  iat?: number;
  exp?: number;
  jti?: string;
}

// ─── session.interface.ts ─────────────────────────────────────────────────────

export interface ISession {
  id: string;
  userId: string;
  deviceId?: string;
  ipAddress?: string;
  isValid: boolean;
  lastActivityAt: Date;
  expiresAt: Date;
  createdAt: Date;
}

// ─── token.interface.ts ───────────────────────────────────────────────────────

export interface ITokenRecord {
  id: string;
  userId: string;
  tokenType: 'refresh' | 'email_verify' | 'password_reset';
  tokenHash: string;
  deviceId?: string;
  ipAddress?: string;
  issuedAt: Date;
  expiresAt: Date;
  lastUsedAt?: Date;
  isRevoked: boolean;
}

export interface IGenerateTokensResult {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

// ─── registration-session.interface.ts ───────────────────────────────────────

export interface IRegistrationSession {
  sessionId: string;
  currentStep: RegistrationStep;
  completedAt?: string;

  // Step 1
  firstName?: string;
  lastName?: string;
  username?: string;
  email?: string;
  phone?: string;
  gender?: gender_enum;
  country?: string;

  // Step 2
  avatarUrl?: string;

  // Step 3
  passwordHash?: string;

  // Step 4
  phoneVerified?: boolean;

  // Meta
  ip?: string;
  userAgent?: string;
  createdAt: string;
  updatedAt: string;
}

// ─── apple-user.interface.ts ──────────────────────────────────────────────────

export interface IAppleUser {
  appleId: string;
  email?: string;
  emailVerified?: boolean;
  isPrivateEmail?: boolean;
}

// ─── auth.interface.ts ────────────────────────────────────────────────────────

export interface IAuthResult {
  user: {
    id: string;
    username: string;
    email: string;
    firstName: string;
    lastName: string;
    profilePictureUrl?: string;
    emailVerifiedAt?: Date | null;
    phoneVerifiedAt?: Date | null;
  };
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface IAvailabilityResult {
  available: boolean;
  message: string;
}
