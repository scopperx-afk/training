// ─── Key-name patterns ────────────────────────────────────────────────────────

const SENSITIVE_KEY_PATTERNS: RegExp[] = [
  /^password$/i,
  /passwd/i,
  /secret/i,
  /^token$/i,
  /[_-]token$/i,
  /api[_-]?key/i,
  /^auth$/i,
  /^authorization$/i,
  /^cookie$/i,
  /^session/i,
  /ssn/i,
  /credit[_-]?card/i,
  /card[_-]?num/i,
  /^cvv$/i,
  /^cvc$/i,
  /^pin$/i,
  /private[_-]?key/i,
  /access[_-]?key/i,
  /refresh[_-]?token/i,
  /bearer/i,
  /x-api-key/i,
  /client[_-]?secret/i,
  /db[_-]?pass/i,
  /database[_-]?pass/i,
  /smtp[_-]?pass/i,
];

// ─── Value-shape patterns ─────────────────────────────────────────────────────

interface ValuePattern {
  pattern: RegExp;
  replacement: string;
}

const SENSITIVE_VALUE_PATTERNS: ValuePattern[] = [
  // JWT — three base64url segments separated by dots
  {
    pattern: /^eyJ[A-Za-z0-9-_]+\.[A-Za-z0-9-_]+\.[A-Za-z0-9-_]*$/,
    replacement: '[JWT_REDACTED]',
  },
  // Bearer token in Authorization header value
  {
    pattern: /^bearer\s+\S+$/i,
    replacement: '[BEARER_REDACTED]',
  },
  // Credit / debit card numbers (13-19 digits, optional spaces or dashes)
  {
    pattern: /\b(?:\d[ -]?){13,19}\b/,
    replacement: '[CC_REDACTED]',
  },
  // US Social Security Number
  {
    pattern: /\b\d{3}-\d{2}-\d{4}\b/,
    replacement: '[SSN_REDACTED]',
  },
  // AWS access keys
  {
    pattern: /\b(AKIA|ASIA|AROA)[A-Z0-9]{16}\b/,
    replacement: '[AWS_KEY_REDACTED]',
  },
];

// ─── Public constants & types ─────────────────────────────────────────────────

export const REDACTED = '[REDACTED]';
const MAX_DEPTH = 8;

// ─── Helpers ──────────────────────────────────────────────────────────────────

function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_PATTERNS.some((re) => re.test(key));
}

function redactStringValue(value: string): string {
  for (const { pattern, replacement } of SENSITIVE_VALUE_PATTERNS) {
    if (pattern.test(value)) return replacement;
  }
  return value;
}

function redactArrayItem(item: unknown, depth: number): unknown {
  if (typeof item === 'string') return redactStringValue(item);
  if (isPlainObject(item)) return redactObject(item as Record<string, unknown>, depth + 1);
  return item;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// ─── Core redaction ───────────────────────────────────────────────────────────

/**
 * Returns a new object with sensitive keys and suspicious values replaced.
 * Never mutates the original.
 */
export function redactObject(
  obj: Record<string, unknown>,
  depth = 0,
): Record<string, unknown> {
  if (depth > MAX_DEPTH) {
    return { '[depth_limit_exceeded]': true };
  }

  const result: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(obj)) {
    // Key is sensitive — redact unconditionally
    if (isSensitiveKey(key)) {
      result[key] = REDACTED;
      continue;
    }

    if (typeof value === 'string') {
      result[key] = redactStringValue(value);
    } else if (Array.isArray(value)) {
      result[key] = value.map((item) => redactArrayItem(item, depth));
    } else if (isPlainObject(value)) {
      result[key] = redactObject(value as Record<string, unknown>, depth + 1);
    } else {
      result[key] = value;
    }
  }

  return result;
}

/**
 * Convenience wrapper — accepts optional metadata and returns a redacted copy.
 * Safe to call with undefined; returns undefined unchanged.
 */
export function redactMetadata(
  metadata?: Record<string, unknown>,
): Record<string, unknown> | undefined {
  if (!metadata) return undefined;
  return redactObject(metadata);
}

/**
 * Adds a custom key pattern at runtime (e.g. domain-specific secret fields).
 * Patterns are appended to the module-level list and take effect immediately.
 */
export function addSensitiveKeyPattern(pattern: RegExp): void {
  SENSITIVE_KEY_PATTERNS.push(pattern);
}

/**
 * Adds a custom value-shape pattern at runtime.
 */
export function addSensitiveValuePattern(pattern: RegExp, replacement: string): void {
  SENSITIVE_VALUE_PATTERNS.push({ pattern, replacement });
}
