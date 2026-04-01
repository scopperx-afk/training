import * as crypto from 'crypto';
import * as bcrypt from 'bcrypt';

// ─── Hashing ─────────────────────────────────────────────────────────────────

/** SHA-256 hash — used for tokens, OTPs stored in Redis */
export function hashSha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

/** bcrypt hash — used for passwords only */
export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

/** bcrypt compare */
export async function verifyPassword(
  password: string,
  hash: string,
): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

// ─── OTP ─────────────────────────────────────────────────────────────────────

/** Generate a cryptographically-secure N-digit OTP */
export function generateOtp(length = 6): string {
  const max = 10 ** length;
  const min = 10 ** (length - 1);
  return crypto.randomInt(min, max).toString();
}

// ─── Tokens ───────────────────────────────────────────────────────────────────

/** Generate a secure random hex token */
export function generateSecureToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}

// ─── Slug ─────────────────────────────────────────────────────────────────────

/** Generate URL-safe slug from username */
export function usernameToSlug(username: string): string {
  return username.toLowerCase().replace(/[^a-z0-9-]/g, '-');
}

// ─── Sanitization ────────────────────────────────────────────────────────────

/** Normalize email to lowercase, trimmed */
export function normalizeEmail(email: string): string {
  return email.toLowerCase().trim();
}

/** Normalize phone to E.164 — ensures leading + */
export function normalizePhone(phone: string): string {
  const cleaned = phone.replace(/\s+/g, '');
  return cleaned.startsWith('+') ? cleaned : `+${cleaned}`;
}

// ─── Time helpers ─────────────────────────────────────────────────────────────

/** Add seconds to now → ISO string */
export function expiresAt(seconds: number): string {
  return new Date(Date.now() + seconds * 1000).toISOString();
}

/** Is an ISO timestamp past now? */
export function isExpired(isoTimestamp: string): boolean {
  return new Date(isoTimestamp) < new Date();
}

/** Seconds remaining until ISO timestamp (0 if past) */
export function secondsUntil(isoTimestamp: string): number {
  return Math.max(
    0,
    Math.floor((new Date(isoTimestamp).getTime() - Date.now()) / 1000),
  );
}
