import { FileCategory } from './storage.types';

// ─── Size Limits ──────────────────────────────────────────────────────────────

/** Default per-category max file size in bytes. */
export const DEFAULT_MAX_FILE_SIZE_BYTES: Record<FileCategory, number> = {
  image: 10  * 1024 * 1024,   // 10 MB
  video: 200 * 1024 * 1024,   // 200 MB
  pdf:   25  * 1024 * 1024,   // 25 MB
} as const;

// ─── Allowed MIME Types ───────────────────────────────────────────────────────
export const DEFAULT_ALLOWED_MIME_TYPES: Record<FileCategory, readonly string[]> = {
  image: [
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/gif',
    'image/webp',
    'image/heic',
    'image/heif',
    'image/avif',
  ],
  video: [
    'video/mp4',
    'video/webm',
    'video/quicktime',      // .mov
    'video/x-matroska',     // .mkv
    'video/x-msvideo',      // .avi
    'video/mpeg',
    'video/3gpp',
  ],
  pdf: [
    'application/pdf',
  ],
} as const;

// ─── Extension Maps ───────────────────────────────────────────────────────────

export const MIME_TO_EXTENSION: Record<string, string> = {
  'image/jpeg':         'jpg',
  'image/jpg':          'jpg',
  'image/png':          'png',
  'image/gif':          'gif',
  'image/webp':         'webp',
  'image/heic':         'heic',
  'image/heif':         'heif',
  'image/avif':         'avif',
  'video/mp4':          'mp4',
  'video/webm':         'webm',
  'video/quicktime':    'mov',
  'video/x-matroska':   'mkv',
  'video/x-msvideo':    'avi',
  'video/mpeg':         'mpeg',
  'video/3gpp':         '3gp',
  'application/pdf':    'pdf',
} as const;

export const SAFE_EXTENSIONS = new Set<string>([
  'jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif', 'avif',
  'mp4', 'webm', 'mov', 'mkv', 'avi', 'mpeg', '3gp',
  'pdf',
]);

export const BLOCKED_EXTENSIONS = new Set<string>([
  'exe', 'dll', 'bat', 'cmd', 'sh', 'bash', 'ps1', 'vbs',
  'js', 'ts', 'jsx', 'tsx', 'mjs', 'cjs',
  'php', 'py', 'rb', 'pl', 'lua',
  'html', 'htm', 'xml', 'svg',   // potential XSS vectors
  'zip', 'tar', 'gz', 'rar', '7z',
  'iso', 'dmg', 'pkg', 'deb', 'rpm',
  'docx', 'xlsx', 'pptx', 'doc', 'xls', 'ppt', // out of scope
]);

// ─── Magic Bytes (file signature detection) ───────────────────────────────────

export interface MagicSignature {
  mime:   string;
  offset: number;      // byte offset to start checking
  bytes:  number[];    // expected byte values (-1 = wildcard)
}

export const MAGIC_SIGNATURES: MagicSignature[] = [
  // JPEG: FF D8 FF
  { mime: 'image/jpeg',      offset: 0, bytes: [0xFF, 0xD8, 0xFF] },
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  { mime: 'image/png',       offset: 0, bytes: [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A] },
  // GIF: 47 49 46 38
  { mime: 'image/gif',       offset: 0, bytes: [0x47, 0x49, 0x46, 0x38] },
  // WebP: 52 49 46 46 ?? ?? ?? ?? 57 45 42 50
  { mime: 'image/webp',      offset: 0, bytes: [0x52, 0x49, 0x46, 0x46, -1, -1, -1, -1, 0x57, 0x45, 0x42, 0x50] },
  // HEIC/HEIF: ftyp at offset 4
  { mime: 'image/heic',      offset: 4, bytes: [0x66, 0x74, 0x79, 0x70] },
  // AVIF: ftyp at offset 4 + avif brand
  { mime: 'image/avif',      offset: 4, bytes: [0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66] },
  // MP4: ftyp at offset 4
  { mime: 'video/mp4',       offset: 4, bytes: [0x66, 0x74, 0x79, 0x70] },
  // WebM: 1A 45 DF A3
  { mime: 'video/webm',      offset: 0, bytes: [0x1A, 0x45, 0xDF, 0xA3] },
  // MOV: ftyp at offset 4
  { mime: 'video/quicktime', offset: 4, bytes: [0x66, 0x74, 0x79, 0x70, 0x71, 0x74] },
  // MKV: 1A 45 DF A3 (same as WebM — Matroska)
  { mime: 'video/x-matroska', offset: 0, bytes: [0x1A, 0x45, 0xDF, 0xA3] },
  // AVI: 52 49 46 46 ... 41 56 49 20
  { mime: 'video/x-msvideo', offset: 0, bytes: [0x52, 0x49, 0x46, 0x46] },
  // PDF: 25 50 44 46 2D  (%PDF-)
  { mime: 'application/pdf', offset: 0, bytes: [0x25, 0x50, 0x44, 0x46, 0x2D] },
] as const;

// ─── Retry Defaults ───────────────────────────────────────────────────────────

export const DEFAULT_MAX_RETRIES      = 3;
export const DEFAULT_RETRY_BASE_DELAY = 500;  // ms
export const DEFAULT_SIGNED_URL_TTL   = 3600; // seconds

// ─── Cache Key Prefixes ───────────────────────────────────────────────────────

export const STORAGE_CACHE_PREFIX_SIGNED_URL = 'storage:signed:download:';
export const STORAGE_CACHE_PREFIX_METADATA   = 'storage:meta:';

// ─── Metric Names ─────────────────────────────────────────────────────────────

export const STORAGE_METRIC_NAMES = {
  UPLOAD_TOTAL:       'storage_uploads_total',
  UPLOAD_BYTES:       'storage_upload_bytes_total',
  UPLOAD_DURATION:    'storage_upload_duration_ms',
  DELETE_TOTAL:       'storage_deletes_total',
  SIGNED_URL_TOTAL:   'storage_signed_urls_total',
  EXISTS_TOTAL:       'storage_exists_checks_total',
  ERROR_TOTAL:        'storage_errors_total',
  COPY_TOTAL:         'storage_copies_total',
  RETRY_TOTAL:        'storage_retries_total',
  VALIDATION_FAIL:    'storage_validation_failures_total',
} as const;

// ─── Event Names ──────────────────────────────────────────────────────────────
export const STORAGE_EVENT_NAMES = {
  FILE_UPLOADED: 'storage.file.uploaded',
  FILE_DELETED:  'storage.file.deleted',
  FILE_COPIED:   'storage.file.copied',
} as const;

// ─── Key Builder Defaults ─────────────────────────────────────────────────────

export const KEY_SEPARATOR = '/' as const;
