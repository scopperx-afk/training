
import { createHash }    from 'crypto';
import { randomUUID }    from 'crypto';
import { extname }       from 'path';
import { MIME_TO_EXTENSION, SAFE_EXTENSIONS, BLOCKED_EXTENSIONS } from './storage.constants';
import { FileCategory }  from './storage.types';

// ─── Hashing ──────────────────────────────────────────────────────────────────

export function computeSha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

// ─── MIME / Extension Utilities ───────────────────────────────────────────────

export function mimeToExtension(mimeType: string): string {
  return MIME_TO_EXTENSION[mimeType.toLowerCase()] ?? 'bin';
}

export function extractExtension(filename: string): string {
  const ext = extname(filename);
  return ext ? ext.slice(1).toLowerCase() : '';
}

export function isSafeExtension(extension: string): boolean {
  return SAFE_EXTENSIONS.has(extension.toLowerCase());
}

export function isBlockedExtension(extension: string): boolean {
  return BLOCKED_EXTENSIONS.has(extension.toLowerCase());
}

export function normalizeMimeType(mime: string): string {
  return mime.toLowerCase().trim().split(';')[0].trim();
}

// ─── Key Building ─────────────────────────────────────────────────────────────

export interface KeyBuilderOptions {
  category:    FileCategory;
  mimeType:    string;
  namespace?:  string;
  folder?:     string;
  fileName?:   string;
  keyPrefix?:  string;
  date?:       Date;
}

export function buildStorageKey(options: KeyBuilderOptions): string {
  const date       = options.date ?? new Date();
  const year       = date.getFullYear().toString();
  const month      = String(date.getMonth() + 1).padStart(2, '0');
  const ext        = mimeToExtension(options.mimeType);
  const baseName   = options.fileName ?? randomUUID();
  const fileName   = `${baseName}.${ext}`;

  const parts: string[] = [];

  if (options.keyPrefix) parts.push(options.keyPrefix);
  parts.push(options.category === 'pdf' ? 'pdf' : `${options.category}s`); // images, videos, pdf
  parts.push(year, month);
  if (options.namespace)  parts.push(options.namespace);
  if (options.folder)     parts.push(options.folder);
  parts.push(fileName);

  return parts.join('/');
}

// ─── URL Utilities ────────────────────────────────────────────────────────────

export function buildPublicUrl(baseUrl: string, key: string): string {
  const normalized = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
  return `${normalized}/${key}`;
}

// ─── Retry Utility ────────────────────────────────────────────────────────────

export function exponentialDelay(attempt: number, baseMs: number): number {
  return Math.min(baseMs * Math.pow(2, attempt - 1), 30_000);
}

// ─── S3 Metadata Sanitization ─────────────────────────────────────────────────

export function sanitizeS3Metadata(metadata: Record<string, unknown>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (value !== null && value !== undefined) {
      const k = key.toLowerCase().replace(/[^a-z0-9-]/g, '-');
      const v = String(value).slice(0, 1024); // S3 metadata value max 2KB but be safe
      result[k] = v;
    }
  }
  return result;
}

// ─── Timestamp ────────────────────────────────────────────────────────────────

export function isoNow(): string {
  return new Date().toISOString();
}

// ─── Category Resolution ──────────────────────────────────────────────────────
export function categoryFromMime(
  mimeType: string,
  allowedTypes: Record<FileCategory, readonly string[]>,
): FileCategory | undefined {
  const mime = normalizeMimeType(mimeType);
  for (const [category, mimes] of Object.entries(allowedTypes) as [FileCategory, readonly string[]][]) {
    if ((mimes as string[]).includes(mime)) return category;
  }
  return undefined;
}
