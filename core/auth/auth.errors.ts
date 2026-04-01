import {
  UnauthorizedException,
  ConflictException,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
  HttpException,
  HttpStatus,
} from '@nestjs/common';

// ─── Error Codes ─────────────────────────────────────────────────────────────

export const AUTH_ERROR_CODES = {
  INVALID_CREDENTIALS: 'AUTH_001',
  ACCOUNT_SUSPENDED: 'AUTH_002',
  ACCOUNT_INACTIVE: 'AUTH_003',
  ACCOUNT_LOCKED: 'AUTH_004',
  EMAIL_ALREADY_EXISTS: 'AUTH_005',
  USERNAME_ALREADY_EXISTS: 'AUTH_006',
  PHONE_ALREADY_EXISTS: 'AUTH_007',
  OTP_INVALID: 'AUTH_008',
  OTP_EXPIRED: 'AUTH_009',
  OTP_MAX_ATTEMPTS: 'AUTH_010',
  OTP_RATE_LIMITED: 'AUTH_011',
  TOKEN_INVALID: 'AUTH_012',
  TOKEN_EXPIRED: 'AUTH_013',
  TOKEN_REVOKED: 'AUTH_014',
  REGISTRATION_SESSION_EXPIRED: 'AUTH_015',
  REGISTRATION_STEP_INVALID: 'AUTH_016',
  APPLE_TOKEN_INVALID: 'AUTH_017',
  PASSWORD_TOO_WEAK: 'AUTH_018',
  PASSWORD_RECENTLY_USED: 'AUTH_019',
  USER_NOT_FOUND: 'AUTH_020',
  BRUTE_FORCE_DETECTED: 'AUTH_021',
} as const;

// ─── Exception Classes ────────────────────────────────────────────────────────

export class AuthException extends HttpException {
  constructor(
    message: string,
    public readonly code: string,
    status: HttpStatus,
  ) {
    super({ message, code }, status);
  }
}

export class InvalidCredentialsException extends AuthException {
  constructor() {
    super(
      'Invalid credentials',
      AUTH_ERROR_CODES.INVALID_CREDENTIALS,
      HttpStatus.UNAUTHORIZED,
    );
  }
}

export class AccountSuspendedException extends AuthException {
  constructor() {
    super(
      'Account is suspended',
      AUTH_ERROR_CODES.ACCOUNT_SUSPENDED,
      HttpStatus.FORBIDDEN,
    );
  }
}

export class AccountLockedException extends AuthException {
  constructor(public readonly lockUntil?: string) {
    super(
      lockUntil
        ? `Account locked until ${lockUntil}`
        : 'Account temporarily locked due to too many failed attempts',
      AUTH_ERROR_CODES.ACCOUNT_LOCKED,
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

export class AccountInactiveException extends AuthException {
  constructor(status: string) {
    super(
      `Account is ${status}`,
      AUTH_ERROR_CODES.ACCOUNT_INACTIVE,
      HttpStatus.FORBIDDEN,
    );
  }
}

export class EmailAlreadyExistsException extends AuthException {
  constructor() {
    super(
      'Email already registered',
      AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS,
      HttpStatus.CONFLICT,
    );
  }
}

export class UsernameAlreadyExistsException extends AuthException {
  constructor() {
    super(
      'Username already taken',
      AUTH_ERROR_CODES.USERNAME_ALREADY_EXISTS,
      HttpStatus.CONFLICT,
    );
  }
}

export class PhoneAlreadyExistsException extends AuthException {
  constructor() {
    super(
      'Phone number already in use',
      AUTH_ERROR_CODES.PHONE_ALREADY_EXISTS,
      HttpStatus.CONFLICT,
    );
  }
}

export class InvalidOtpException extends AuthException {
  constructor(public readonly attemptsLeft: number) {
    super(
      `Invalid OTP. ${attemptsLeft} attempt(s) remaining`,
      AUTH_ERROR_CODES.OTP_INVALID,
      HttpStatus.BAD_REQUEST,
    );
  }
}

export class ExpiredOtpException extends AuthException {
  constructor() {
    super(
      'OTP has expired. Please request a new one',
      AUTH_ERROR_CODES.OTP_EXPIRED,
      HttpStatus.BAD_REQUEST,
    );
  }
}

export class OtpMaxAttemptsException extends AuthException {
  constructor() {
    super(
      'Maximum OTP attempts exceeded',
      AUTH_ERROR_CODES.OTP_MAX_ATTEMPTS,
      HttpStatus.BAD_REQUEST,
    );
  }
}

export class OtpRateLimitedException extends AuthException {
  constructor(waitSeconds: number) {
    super(
      `Please wait ${waitSeconds} second(s) before requesting a new OTP`,
      AUTH_ERROR_CODES.OTP_RATE_LIMITED,
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

export class InvalidTokenException extends AuthException {
  constructor() {
    super(
      'Invalid or expired token',
      AUTH_ERROR_CODES.TOKEN_INVALID,
      HttpStatus.UNAUTHORIZED,
    );
  }
}

export class RevokedTokenException extends AuthException {
  constructor() {
    super(
      'Token has been revoked',
      AUTH_ERROR_CODES.TOKEN_REVOKED,
      HttpStatus.UNAUTHORIZED,
    );
  }
}

export class RegistrationSessionExpiredException extends AuthException {
  constructor() {
    super(
      'Registration session expired. Please start over',
      AUTH_ERROR_CODES.REGISTRATION_SESSION_EXPIRED,
      HttpStatus.BAD_REQUEST,
    );
  }
}

export class InvalidRegistrationStepException extends AuthException {
  constructor(expected: number, received: number) {
    super(
      `Invalid registration step. Expected step ${expected}, got ${received}`,
      AUTH_ERROR_CODES.REGISTRATION_STEP_INVALID,
      HttpStatus.BAD_REQUEST,
    );
  }
}

export class InvalidAppleTokenException extends AuthException {
  constructor() {
    super(
      'Invalid Apple identity token',
      AUTH_ERROR_CODES.APPLE_TOKEN_INVALID,
      HttpStatus.UNAUTHORIZED,
    );
  }
}

export class PasswordRecentlyUsedException extends AuthException {
  constructor() {
    super(
      'Password was recently used. Please choose a different password',
      AUTH_ERROR_CODES.PASSWORD_RECENTLY_USED,
      HttpStatus.BAD_REQUEST,
    );
  }
}

export class UserNotFoundException extends AuthException {
  constructor() {
    super(
      'User not found',
      AUTH_ERROR_CODES.USER_NOT_FOUND,
      HttpStatus.NOT_FOUND,
    );
  }
}

export class BruteForceDetectedException extends AuthException {
  constructor() {
    super(
      'Too many failed attempts. Please try again later',
      AUTH_ERROR_CODES.BRUTE_FORCE_DETECTED,
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
