// ─── Cache Key Prefixes ───────────────────────────────────────────────────────

export const AUTH_CACHE_KEYS = {
  /** Availability check — email exists */
  emailExists: (email: string) => `auth:avail:email:${email}`,
  /** Availability check — username exists */
  usernameExists: (username: string) => `auth:avail:username:${username}`,
  /** Availability check — phone exists */
  phoneExists: (phone: string) => `auth:avail:phone:${phone}`,
  /** Cached user for JWT validation */
  userById: (userId: string) => `auth:user:${userId}`,
  /** Cached user lookup by identifier (email/username/phone) */
  userByIdentifier: (id: string) => `auth:user:ident:${id}`,
  /** Multi-step registration session */
  registrationSession: (sessionId: string) => `auth:reg:session:${sessionId}`,
  /** OTP record */
  otp: (phone: string, purpose: OtpPurpose) => `auth:otp:${purpose}:${phone}`,
  /** OTP rate-limit window */
  otpRateLimit: (phone: string) => `auth:otp:rl:${phone}`,
  /** Brute-force counter per IP */
  bruteForceIp: (ip: string) => `auth:bf:ip:${ip}`,
  /** Brute-force counter per user */
  bruteForceUser: (userId: string) => `auth:bf:user:${userId}`,
  /** Account lock flag */
  accountLocked: (userId: string) => `auth:lock:${userId}`,
  /** Password reset token */
  passwordResetToken: (token: string) => `auth:pwd:reset:${token}`,
} as const;

// ─── Cache TTLs (seconds) ─────────────────────────────────────────────────────

export const AUTH_CACHE_TTL = {
  availabilityCheck: 300, // 5 min
  userById: 900, // 15 min
  userByIdentifier: 300, // 5 min
  registrationSession: 1_800, // 30 min
  otp: 600, // 10 min
  otpRateLimit: 60, // 1 min
  passwordResetToken: 3_600, // 1 hr
  accountLocked: 1_800, // 30 min
} as const;

// ─── Brute-force Thresholds ───────────────────────────────────────────────────

export const BRUTE_FORCE = {
  maxAttemptsPerIp: 10,
  maxAttemptsPerUser: 5,
  windowSeconds: 900, // 15 min
  lockDurationSeconds: 1_800, // 30 min
} as const;

// ─── OTP Config ───────────────────────────────────────────────────────────────

export const OTP_CONFIG = {
  length: 6,
  expirySeconds: 600, // 10 min
  maxAttempts: 3,
  rateLimitSeconds: 60, // 1 min between sends
  resendCooldownSeconds: 30,
} as const;

// ─── Token Config ─────────────────────────────────────────────────────────────

export const TOKEN_CONFIG = {
  accessExpirySeconds: 900, // 15 min
  refreshExpiryDays: 30,
  refreshExpirySeconds: 2_592_000, // 30 days
  emailVerifyExpiryHours: 24,
} as const;

// ─── Registration Session Steps ───────────────────────────────────────────────

export const REGISTRATION_STEPS = {
  BASIC_INFO: 1,
  AVATAR: 2,
  PASSWORD: 3,
  VERIFY_OTP: 4,
} as const;

export type RegistrationStep =
  (typeof REGISTRATION_STEPS)[keyof typeof REGISTRATION_STEPS];

// ─── OTP Purposes ─────────────────────────────────────────────────────────────

export type OtpPurpose = 'phone_verification' | 'password_reset';

// ─── Module Source (for events) ───────────────────────────────────────────────

export const AUTH_SOURCE = 'auth-module' as const;

// ─── Queue Names ─────────────────────────────────────────────────────────────

export const AUTH_QUEUE = {
  name: 'auth' as const,
  jobs: {
    sendWelcomeEmail: 'send-welcome-email',
    cleanupSessions: 'cleanup-sessions',
    cleanupTokens: 'cleanup-tokens',
  },
} as const;

// ─── DI Tokens ────────────────────────────────────────────────────────────────

export const AUTH_LOGGER_TOKEN = 'AUTH_LOGGER';
export const AUTH_CONFIG_TOKEN = 'AUTH_CONFIG';
