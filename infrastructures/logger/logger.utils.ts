import { randomUUID } from 'crypto';
import { LogEntry, LogLevel } from './logger.types';
import {
  LOG_LEVEL_COLORS,
  LOG_LEVEL_PRIORITY,
  RESET_COLOR,
  DIM_COLOR,
  BOLD_COLOR,
} from './logger.constants';

// ─── ID Generation ───────────────────────────────────────────────────────────

/**
 * Generates a v4 UUID for request tracking.
 * Uses Node's native crypto — no external deps required.
 */
export function generateRequestId(): string {
  return randomUUID();
}

// ─── Timestamp ────────────────────────────────────────────────────────────────

export function getCurrentTimestamp(): string {
  return new Date().toISOString();
}

// ─── Level Filtering ──────────────────────────────────────────────────────────

/**
 * Returns true if `candidate` meets or exceeds `minimum` priority.
 */
export function isLevelEnabled(candidate: LogLevel, minimum: LogLevel): boolean {
  return LOG_LEVEL_PRIORITY[candidate] >= LOG_LEVEL_PRIORITY[minimum];
}

// ─── Error Serialization ──────────────────────────────────────────────────────

export interface SerializedError {
  message: string;
  name: string;
  stack?: string;
  code?: string | number;
  [key: string]: unknown;
}

/**
 * Safely extracts error details regardless of the thrown value type.
 * Handles Error objects, strings, plain objects, and anything else.
 */
export function serializeError(error: unknown): SerializedError {
  if (error instanceof Error) {
    const serialized: SerializedError = {
      name: error.name,
      message: error.message,
      stack: error.stack,
    };

    // Capture extra enumerable properties (e.g., HttpException.status)
    for (const key of Object.keys(error)) {
      if (!(key in serialized)) {
        serialized[key] = (error as unknown as Record<string, unknown>)[key];

      }
    }

    return serialized;
  }

  if (typeof error === 'string') {
    return { name: 'Error', message: error };
  }

  if (error !== null && typeof error === 'object') {
    return {
      name: 'UnknownError',
      message: 'An unknown object was thrown',
      ...(error as Record<string, unknown>),
    };
  }

  return {
    name: 'UnknownError',
    message: String(error),
  };
}

// ─── JSON Formatting ──────────────────────────────────────────────────────────

/**
 * Serializes a log entry to a compact JSON string.
 * Strips undefined fields to keep output clean.
 */
export function formatAsJson(entry: LogEntry): string {
  // Build ordered object — level and message first for readability in log viewers
  const ordered: Record<string, unknown> = {
    timestamp: entry.timestamp,
    level: entry.level,
    message: entry.message,
  };

  if (entry.context)    ordered['context']    = entry.context;
  if (entry.requestId)  ordered['requestId']  = entry.requestId;
  if (entry.httpMethod) ordered['httpMethod'] = entry.httpMethod;
  if (entry.url)        ordered['url']        = entry.url;
  if (entry.statusCode) ordered['statusCode'] = entry.statusCode;
  if (entry.durationMs !== undefined) ordered['durationMs'] = entry.durationMs;
  if (entry.metadata && Object.keys(entry.metadata).length > 0) {
    ordered['metadata'] = entry.metadata;
  }
  if (entry.stack) ordered['stack'] = entry.stack;

  return JSON.stringify(ordered);
}

// ─── Pretty Formatting ────────────────────────────────────────────────────────

const LEVEL_LABELS: Record<LogLevel, string> = {
  info:  ' INFO ',
  warn:  ' WARN ',
  error: ' ERR  ',
  debug: ' DBG  ',
  audit: ' AUDIT',
};

/**
 * Formats a log entry for human-readable console output.
 * Designed for development; production should use JSON.
 */
export function formatAsPretty(entry: LogEntry): string {
  const color     = LOG_LEVEL_COLORS[entry.level];
  const label     = LEVEL_LABELS[entry.level];
  const ts        = `${DIM_COLOR}${entry.timestamp}${RESET_COLOR}`;
  const lvl       = `${color}${BOLD_COLOR}[${label}]${RESET_COLOR}`;
  const ctx       = entry.context
    ? `${DIM_COLOR}[${entry.context}]${RESET_COLOR} `
    : '';
  const reqId     = entry.requestId
    ? `${DIM_COLOR}rid:${entry.requestId.slice(0, 8)}${RESET_COLOR} `
    : '';
  const msg       = `${color}${entry.message}${RESET_COLOR}`;

  let output = `${ts} ${lvl} ${ctx}${reqId}${msg}`;

  if (entry.httpMethod && entry.url) {
    const status = entry.statusCode
      ? ` → ${colorizeStatus(entry.statusCode)}`
      : '';
    const dur = entry.durationMs !== undefined
      ? ` ${DIM_COLOR}(${entry.durationMs}ms)${RESET_COLOR}`
      : '';
    output += `\n  ${DIM_COLOR}${entry.httpMethod}${RESET_COLOR} ${entry.url}${status}${dur}`;
  }

  if (entry.metadata && Object.keys(entry.metadata).length > 0) {
    output += `\n  ${DIM_COLOR}${JSON.stringify(entry.metadata, null, 2)}${RESET_COLOR}`;
  }

  if (entry.stack) {
    output += `\n${color}${entry.stack}${RESET_COLOR}`;
  }

  return output;
}

function colorizeStatus(code: number): string {
  if (code >= 500) return `\x1b[31m${code}\x1b[0m`;
  if (code >= 400) return `\x1b[33m${code}\x1b[0m`;
  if (code >= 300) return `\x1b[36m${code}\x1b[0m`;
  return `\x1b[32m${code}\x1b[0m`;
}

// ─── Metadata Sanitization ────────────────────────────────────────────────────

const SENSITIVE_KEYS = new Set([
  'password', 'token', 'secret', 'authorization',
  'cookie', 'ssn', 'creditcard', 'cvv', 'pin',
]);

/**
 * Recursively redacts known sensitive keys from metadata objects.
 * Protects against accidental credential logging.
 */
export function sanitizeMetadata(
  obj: Record<string, unknown>,
  depth = 0,
): Record<string, unknown> {
  if (depth > 5) return obj; // Guard against deeply nested objects

  const result: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(obj)) {
    const lower = key.toLowerCase();
    if (SENSITIVE_KEYS.has(lower)) {
      result[key] = '[REDACTED]';
    } else if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      result[key] = sanitizeMetadata(value as Record<string, unknown>, depth + 1);
    } else {
      result[key] = value;
    }
  }

  return result;
}

// ─── Misc ─────────────────────────────────────────────────────────────────────

export function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}
