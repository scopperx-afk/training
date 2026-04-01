// src/users/errors/users.errors.ts
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';

// ─── Error codes ──────────────────────────────────────────────────────────────
//
// Only codes for errors that the SERVICE LAYER can actually throw.
// Validation-layer errors (invalid email format, invalid phone format) are
// handled by class-validator pipes before they ever reach the service — they
// do not belong here.

export const UserErrorCode = {
  // User entity
  USER_NOT_FOUND: 'USER_001',
  EMAIL_TAKEN: 'USER_002',
  PHONE_TAKEN: 'USER_003',

  // Education entity
  EDUCATION_NOT_FOUND: 'EDU_001',

  // Work entity
  WORK_NOT_FOUND: 'WORK_001',

  // Ownership / access
  ACCESS_DENIED: 'USERS_FORBIDDEN',
} as const;

export type UserErrorCode = (typeof UserErrorCode)[keyof typeof UserErrorCode];

// ─── Typed response body ──────────────────────────────────────────────────────

interface ErrorBody {
  code: UserErrorCode;
  message: string;
  context?: Record<string, unknown>;
}

// ─── Factory — single place to create domain exceptions ──────────────────────

export class UserExceptions {
  static notFound(userId?: string): NotFoundException {
    return new NotFoundException(
      body(UserErrorCode.USER_NOT_FOUND, 'User not found', { userId }),
    );
  }

  static emailTaken(email: string): ConflictException {
    return new ConflictException(
      body(UserErrorCode.EMAIL_TAKEN, 'Email is already in use', { email }),
    );
  }

  static phoneTaken(): ConflictException {
    return new ConflictException(
      body(UserErrorCode.PHONE_TAKEN, 'Phone number is already in use'),
    );
  }

  static educationNotFound(educationId?: string): NotFoundException {
    return new NotFoundException(
      body(UserErrorCode.EDUCATION_NOT_FOUND, 'Education record not found', {
        educationId,
      }),
    );
  }

  static workNotFound(workId?: string): NotFoundException {
    return new NotFoundException(
      body(UserErrorCode.WORK_NOT_FOUND, 'Work experience not found', {
        workId,
      }),
    );
  }

  static accessDenied(): ForbiddenException {
    return new ForbiddenException(
      body(
        UserErrorCode.ACCESS_DENIED,
        'You do not have access to this resource',
      ),
    );
  }
}

// ─── Helper ───────────────────────────────────────────────────────────────────

function body(
  code: UserErrorCode,
  message: string,
  context?: Record<string, unknown>,
): ErrorBody {
  return { code, message, ...(context ? { context } : {}) };
}
