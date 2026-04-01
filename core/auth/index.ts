// ─── Module ───────────────────────────────────────────────────────────────────
export { AuthModule } from './auth.module';

// ─── Controller ───────────────────────────────────────────────────────────────
export { AuthController } from './auth.controller';

// ─── Core service ─────────────────────────────────────────────────────────────
export { AuthService } from './auth.service';

// ─── Sub-services ─────────────────────────────────────────────────────────────
export { TokenService } from './services/token.service';
export { OtpService } from './services/otp.service';
export { PasswordService } from './services/password.service';
export { SecurityService } from './services/security.service';
export { SessionService } from './services/session.service';
export { RegistrationSessionService } from './services/registration-session.service';
export { AuthCacheService } from './services/auth-cache.service';
export { AuthEventPublisher } from './services/auth-event-publisher.service';
export { AuthQueueService } from './services/auth-queue.service';
export { AppleAuthService } from './services/apple-auth.service';
export { TwilioService } from './services/twilio.service';
export { AuthMetrics } from './services/auth.metrics';

// ─── Strategies ───────────────────────────────────────────────────────────────
export {
  JwtStrategy,
  LocalStrategy,
  RefreshStrategy,
  JwtOptionalStrategy,
  AppleStrategy,
} from './strategies/index';

// ─── Guards ───────────────────────────────────────────────────────────────────
export {
  JwtAuthGuard,
  LocalAuthGuard,
  RefreshAuthGuard,
  OptionalJwtGuard,
  RolesGuard,
  PermissionsGuard,
  WsJwtGuard,
} from './guards/index';

// ─── Decorators ───────────────────────────────────────────────────────────────
export {
  Public,
  IS_PUBLIC_KEY,
  Auth,
  Roles,
  ROLES_KEY,
  Permissions,
  PERMISSIONS_KEY,
  CurrentUser,
  CurrentUserId,
  CurrentAccount,
  CurrentAccountId,
  RateLimit,
  StrictRateLimit,
  MediumRateLimit,
  LightRateLimit,
  RATE_LIMIT_KEY,
  Idempotent,
  IDEMPOTENT_KEY,
  AuditLog,
  AUDIT_LOG_KEY,
} from './decorators/index';
export type { RateLimitOptions, AuditLogMeta } from './decorators/index';

// ─── DTOs ─────────────────────────────────────────────────────────────────────
export { RegisterStep1Dto } from './dto/register/step1-basic-info.dto';
export {
  RegisterStep2Dto,
  RegisterStep3Dto,
  RegisterStep4Dto,
} from './dto/register/steps2-4.dto';
export {
  LoginDto,
  LogoutDto,
  RefreshTokenDto,
  ForgotPasswordDto,
  ResetPasswordDto,
  ChangePasswordDto,
  AppleAuthDto,
  VerifyPhoneDto,
  ResendOtpDto,
  CheckEmailDto,
  CheckUsernameDto,
  CheckPhoneDto,
} from './dto/index';

// ─── Types ────────────────────────────────────────────────────────────────────
export type {
  AuthenticatedUser,
  TokenPair,
  AccessTokenPayload,
  RefreshTokenPayload,
  RegistrationSessionData,
  LoginContext,
  OtpRecord,
  AppleTokenClaims,
} from './auth.types';
export type { OtpPurpose, RegistrationStep } from './auth.constants';

// ─── Interfaces ───────────────────────────────────────────────────────────────
export type {
  IAuthResult,
  IAvailabilityResult,
  IRegistrationSession,
  IJwtPayload,
  ISession,
  ITokenRecord,
  IGenerateTokensResult,
  IAppleUser,
} from './interfaces/auth.interface';

// ─── Errors ───────────────────────────────────────────────────────────────────
export {
  AuthException,
  AUTH_ERROR_CODES,
  InvalidCredentialsException,
  AccountSuspendedException,
  AccountLockedException,
  AccountInactiveException,
  EmailAlreadyExistsException,
  UsernameAlreadyExistsException,
  PhoneAlreadyExistsException,
  InvalidOtpException,
  ExpiredOtpException,
  OtpMaxAttemptsException,
  OtpRateLimitedException,
  InvalidTokenException,
  RevokedTokenException,
  RegistrationSessionExpiredException,
  InvalidRegistrationStepException,
  InvalidAppleTokenException,
  PasswordRecentlyUsedException,
  UserNotFoundException,
  BruteForceDetectedException,
} from './auth.errors';

// ─── Events ───────────────────────────────────────────────────────────────────
export {
  AUTH_EVENT_NAMES,
  UserRegisteredEvent,
  UserLoggedInEvent,
  UserLoggedOutEvent,
  PasswordChangedEvent,
  PasswordResetEvent,
  PhoneVerifiedEvent,
  AccountLockedEvent,
  AccountUnlockedEvent,
  SessionRevokedEvent,
  AppleLinkedEvent,
} from './events/auth.events';
export type {
  UserRegisteredPayload,
  UserLoggedInPayload,
  UserLoggedOutPayload,
  PasswordChangedPayload,
  PasswordResetPayload,
  PhoneVerifiedPayload,
  AccountLockedPayload,
  AccountUnlockedPayload,
  SessionRevokedPayload,
  AppleLinkedPayload,
} from './events/auth.events';

// ─── Queue jobs ───────────────────────────────────────────────────────────────
export {
  SendWelcomeEmailJob,
  CleanupSessionsJob,
  CleanupTokensJob,
} from './events/auth.jobs';
export type {
  SendWelcomeEmailPayload,
  CleanupSessionsPayload,
} from './events/auth.jobs';

// ─── Health ───────────────────────────────────────────────────────────────────
export { AuthHealthIndicator } from './health/auth-health.indicator';
export { AuthHealthController } from './health/auth.health';

// ─── Middleware ───────────────────────────────────────────────────────────────
export { AuthMiddleware } from './middleware/auth.middleware';
export { SessionMiddleware } from './middleware/session.middleware';

// ─── Config ───────────────────────────────────────────────────────────────────
export { authConfig } from './auth.config';
export type { AuthConfig } from './auth.config';

// ─── Utils (public helpers other modules may need) ────────────────────────────
export {
  hashPassword,
  verifyPassword,
  hashSha256,
  generateOtp,
  generateSecureToken,
  normalizeEmail,
  normalizePhone,
  usernameToSlug,
} from './auth.utils';
