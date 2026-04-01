// src/shared/helpers/sanitize.helper.ts

/**
 * Strips HTML tags and trims whitespace.
 * Suitable for short text fields: bio, descriptions, titles.
 */
export function sanitizeText(
  value: string | null | undefined,
): string | undefined {
  if (value == null) return undefined;
  return value
    .replace(/<[^>]*>/g, '') // strip HTML tags
    .replace(/\s{2,}/g, ' ') // collapse multiple spaces
    .trim();
}

/**
 * Normalises an email address: lowercase + trim.
 */
export function normalizeEmail(email: string): string {
  return email.toLowerCase().trim();
}

/**
 * Strips non-digit characters from a phone number, preserving leading +.
 */
export function normalizePhone(phone: string): string {
  const trimmed = phone.trim();
  const prefix = trimmed.startsWith('+') ? '+' : '';
  return prefix + trimmed.replace(/\D/g, '');
}

/**
 * Sanitizes a URL: trims, rejects javascript: and data: schemes.
 * Returns undefined when invalid.
 */
export function sanitizeUrl(
  value: string | null | undefined,
): string | undefined {
  if (value == null) return undefined;
  const trimmed = value.trim();
  if (/^(javascript|data):/i.test(trimmed)) return undefined;
  return trimmed;
}
