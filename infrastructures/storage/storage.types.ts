

export type FileCategory   = 'image' | 'video' | 'pdf';
export type FileVisibility = 'public' | 'private';

// ─── Upload ───────────────────────────────────────────────────────────────────

export interface UploadOptions {
  key?:           string;
  namespace?:     string;
  folder?:        string;
  fileName?:      string;
  computeHash?:   boolean;
  visibility?:    FileVisibility;
  contentType?:   string;
  cacheControl?:  string;
  metadata?:      Record<string, string>;
  requestId?:     string;
  correlationId?: string;
  imagePreset?: string;
  generateThumbnail?: boolean;
  thumbnailConfig?: {
    width?:   number;
    height?:  number;
    format?:  string;
    quality?: number;
  };
  virusScanMode?: 'pre' | 'async' | 'disabled';
  skipDedup?: boolean;
  dedupScope?: string;
}

export interface IFileObject {
  readonly key:        string;
  readonly bucket:     string;
  readonly url:        string;
  readonly publicUrl?: string;
  readonly mimeType:   string;
  readonly size:       number;
  readonly extension:  string;
  readonly category:   FileCategory;
  readonly isPublic:   boolean;
  readonly hash?:      string;
  readonly uploadedAt: string;
  readonly metadata?:  Record<string, string>;

  // ── Advanced result fields ────────────────────────────────────────────────
  readonly thumbnailKey?:  string;
  readonly thumbnailUrl?:  string;
  readonly width?:         number;
  readonly height?:        number;
  readonly isDuplicate?:   boolean;
}

// ─── Delete ───────────────────────────────────────────────────────────────────

export interface DeleteOptions {
  requestId?:     string;
  correlationId?: string;
  invalidateCdn?: boolean;
}

// ─── Signed URLs ──────────────────────────────────────────────────────────────

export interface SignedDownloadUrlOptions {
  expiresInSeconds?:  number;
  requestId?:         string;
  correlationId?:     string;
}

export interface SignedUploadUrlOptions {
  key:                string;
  contentType:        string;
  maxSizeBytes?:      number;
  expiresInSeconds?:  number;
  requestId?:         string;
  correlationId?:     string;
}

export interface SignedDownloadUrlResult {
  url:       string;
  key:       string;
  expiresAt: string;
}

export interface SignedUploadUrlResult {
  url:       string;
  key:       string;
  expiresAt: string;
}

// ─── Metadata ─────────────────────────────────────────────────────────────────

export interface ObjectMetadata {
  key:           string;
  size:          number;
  contentType:   string;
  lastModified:  Date;
  etag?:         string;
  metadata?:     Record<string, string>;
}

export interface CopyOptions {
  visibility?:    FileVisibility;
  requestId?:     string;
  correlationId?: string;
  invalidateCdn?: boolean;
}

// ─── Stats / Health ───────────────────────────────────────────────────────────

export interface StorageStats {
  uploads:          number;
  deletes:          number;
  signedUrlsIssued: number;
  errors:           number;
  bytesUploaded:    number;
  capturedAt:       string;
}

export interface StorageHealthSnapshot {
  status:      'healthy' | 'degraded' | 'unavailable';
  bucket:      string;
  endpoint:    string;
  pingMs?:     number;
  stats:       StorageStats;
  capturedAt:  string;
  features: {
    dedup:        boolean;
    virusScan:    boolean;
    imageProcessing: boolean;
    queue:        boolean;
    cdn:          boolean;
    multipart:    boolean;
  };
}

// ─── Module Options ───────────────────────────────────────────────────────────

export interface StorageModuleOptions {
  accountId:               string;
  accessKeyId:             string;
  secretAccessKey:         string;
  bucketName:              string;
  endpoint?:               string;
  publicBaseUrl?:          string;
  signedUrlExpiresInSeconds?: number;
  defaultVisibility?:      FileVisibility;
  keyPrefix?:              string;
  maxFileSizeBytes?:       Partial<Record<FileCategory, number>>;
  allowedMimeTypes?:       Partial<Record<FileCategory, string[]>>;
  safeMode?:               boolean;
  maxRetries?:             number;
  retryBaseDelayMs?:       number;
  signedUrlCacheTtlSeconds?: number;

  // ── Advanced feature config ───────────────────────────────────────────────

  dedup?: {
    enabled:    boolean;
    scope:      'global' | 'namespace' | 'disabled';
    ttlSeconds: number;
  };

  imageProcessing?: {
    defaultPreset?:    string;
    autoThumbnail?:    boolean;
    thumbnailWidth?:   number;
    thumbnailHeight?:  number;
    thumbnailFormat?:  string;
  };

  virusScan?: {
    mode:       'pre' | 'async' | 'disabled';
    onInfected: 'reject' | 'quarantine';
  };

  multipart?: {
    sessionTtlSeconds?: number;
    autoMultipartThresholdBytes?: number;
  };
}

// ─── Validation ───────────────────────────────────────────────────────────────

export interface ValidationInput {
  buffer:        Buffer;
  mimeType?:     string;
  size:          number;
  originalName?: string;
}

export interface ValidationResult {
  isValid:           boolean;
  detectedCategory?: FileCategory;
  normalizedMime?:   string;
  extension?:        string;
  reason?:           string;
  errorCode?:        StorageValidationError;
}

export type StorageValidationError =
  | 'EMPTY_FILE'
  | 'UNSUPPORTED_MIME'
  | 'FILE_TOO_LARGE'
  | 'UNSAFE_EXTENSION'
  | 'MIME_EXTENSION_MISMATCH'
  | 'CORRUPT_OR_UNREADABLE';
