
import { UploadOptions, FileCategory, IFileObject } from '../storage.types';

// ─── Session ──────────────────────────────────────────────────────────────────

export interface MultipartSession {
  /** Unique session ID returned to the caller after initiation. */
  sessionId:    string;
  /** The R2/S3 UploadId returned by CreateMultipartUpload. */
  uploadId:     string;
  /** The final storage key. */
  key:          string;
  /** Target bucket. */
  bucket:       string;
  /** MIME type for the object. */
  contentType:  string;
  /** File category derived from contentType. */
  category:     FileCategory;
  /** Total expected file size in bytes (optional — used for progress). */
  totalBytes?:  number;
  /** Parts successfully uploaded so far. */
  parts:        UploadedPart[];
  /** ISO-8601 timestamp when session was created. */
  createdAt:    string;
  /** ISO-8601 expiry timestamp. After this the session is abandoned. */
  expiresAt:    string;
  /** Caller-supplied options forwarded to the final upload. */
  uploadOptions: Pick<UploadOptions, 'namespace' | 'folder' | 'visibility' | 'metadata' | 'requestId' | 'correlationId'>;
}

export interface UploadedPart {
  /** 1-based part number (R2/S3 requirement). */
  partNumber: number;
  /** ETag returned by R2 for this part — required for CompleteMultipartUpload. */
  etag:       string;
  /** Size of this part in bytes. */
  size:       number;
}

// ─── Initiate ─────────────────────────────────────────────────────────────────

export interface InitiateMultipartOptions extends Pick<UploadOptions,
  'namespace' | 'folder' | 'fileName' | 'visibility' | 'metadata' | 'requestId' | 'correlationId'
> {
  contentType:  string;
  /** Expected total file size (optional — used for progress tracking). */
  totalBytes?:  number;
  /** Override the auto-generated key. */
  key?:         string;
}

export interface InitiateMultipartResult {
  /** Unique session token — pass this to every subsequent call. */
  sessionId:   string;
  /** The key that will be used for the final object. */
  key:         string;
  /**
   * Minimum part size in bytes (5 MB, S3/R2 requirement).
   * Clients MUST send parts of at least this size, except the last part.
   */
  minPartSize: number;
  /**
   * Maximum part size in bytes (5 GB, S3 hard limit).
   */
  maxPartSize: number;
  /** ISO-8601 session expiry. After this, the session is abandoned. */
  expiresAt:   string;
}

// ─── Upload Part ──────────────────────────────────────────────────────────────

export interface UploadPartResult {
  partNumber:    number;
  etag:          string;
  size:          number;
  /** How many parts have been uploaded so far in this session. */
  partsUploaded: number;
  /** Estimated total progress (0–100). Only meaningful if totalBytes was set. */
  progressPct?:  number;
}

// ─── Complete ─────────────────────────────────────────────────────────────────

export interface CompleteMultipartResult {
  /** The fully assembled file object. */
  file:         IFileObject;
  /** Total number of parts that were assembled. */
  partCount:    number;
  /** Total assembled size in bytes. */
  totalBytes:   number;
}

// ─── Constants ────────────────────────────────────────────────────────────────

/** Minimum part size enforced by R2/S3: 5 MB */
export const MULTIPART_MIN_PART_SIZE = 5 * 1024 * 1024;

/** Maximum part size enforced by S3: 5 GB */
export const MULTIPART_MAX_PART_SIZE = 5 * 1024 * 1024 * 1024;

/** Maximum number of parts per upload (R2/S3 limit: 10,000) */
export const MULTIPART_MAX_PARTS = 10_000;

/** Cache key prefix for multipart sessions */
export const MULTIPART_SESSION_PREFIX = 'storage:multipart:session:';

/** Default session TTL: 24 hours */
export const MULTIPART_SESSION_TTL_SECONDS = 24 * 60 * 60;
