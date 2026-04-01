import { gender_enum } from '@prisma/client';
import { RegistrationStep } from './auth.constants';

// ─── JWT Payloads ─────────────────────────────────────────────────────────────

export interface AccessTokenPayload {
  sub: string; // userId
  type: 'access';
  jti?: string; // optional token ID for revocation
}

export interface RefreshTokenPayload {
  sub: string;
  type: 'refresh';
  deviceId?: string;
  ip?: string;
}

// ─── Authenticated User (req.user) ───────────────────────────────────────────

export interface AuthenticatedUser {
  userId: string;
  username: string;
  email: string;
  firstName: string;
  lastName: string;
}

// ─── Token Pair ──────────────────────────────────────────────────────────────

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

// ─── Registration Session ─────────────────────────────────────────────────────

export interface RegistrationSessionData {
  sessionId: string;
  currentStep: RegistrationStep;
  completedAt?: string; // ISO timestamp when fully completed

  // Step 1 — Basic Info
  firstName?: string;
  lastName?: string;
  username?: string;
  email?: string;
  phone?: string;
  gender?: gender_enum;
  country?: string;

  // Step 2 — Avatar
  avatarUrl?: string;

  // Step 3 — Password
  passwordHash?: string;

  // Step 4 — OTP verified
  phoneVerified?: boolean;

  // Metadata
  ip?: string;
  userAgent?: string;
  createdAt: string;
  updatedAt: string;
}

// ─── OTP Record (stored in Redis) ────────────────────────────────────────────

export interface OtpRecord {
  phone: string;
  otpHash: string;
  purpose: string;
  expiresAt: string; // ISO timestamp
  attempts: number;
  createdAt: string;
}

// ─── Availability Check Result ───────────────────────────────────────────────

export interface AvailabilityResult {
  available: boolean;
  message: string;
}

// ─── Login Context ────────────────────────────────────────────────────────────

export interface LoginContext {
  ip?: string;
  userAgent?: string;
  deviceId?: string;
}

// ─── Apple Auth ───────────────────────────────────────────────────────────────

export interface AppleTokenClaims {
  sub: string; // Apple user ID
  email?: string;
  email_verified?: boolean;
  is_private_email?: boolean;
}

// ─── Security Check Result ───────────────────────────────────────────────────

export interface SecurityCheckResult {
  allowed: boolean;
  reason?: string;
  lockUntil?: string;
}
