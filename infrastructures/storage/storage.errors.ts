
// ─── Base ─────────────────────────────────────────────────────────────────────

export abstract class StorageError extends Error {
  abstract readonly errorCode: string;
  abstract readonly retryable: boolean;

  constructor(message: string, public readonly cause?: unknown) {
    super(message);
    this.name = this.constructor.name;
  }
}

// ─── Validation Errors ────────────────────────────────────────────────────────

/** File is empty (zero bytes or null buffer). */
export class EmptyFileError extends StorageError {
  readonly errorCode = 'EMPTY_FILE';
  readonly retryable = false;
  constructor() {
    super('[StorageModule] File is empty. Provide a non-empty buffer.');
  }
}

/** MIME type is not allowed for this category. */
export class UnsupportedMimeTypeError extends StorageError {
  readonly errorCode = 'UNSUPPORTED_MIME';
  readonly retryable = false;
  constructor(
    public readonly mimeType: string,
    public readonly allowed: readonly string[],
  ) {
    super(
      `[StorageModule] MIME type "${mimeType}" is not supported. ` +
      `Allowed types: ${allowed.slice(0, 5).join(', ')}${allowed.length > 5 ? '...' : ''}.`,
    );
  }
}

/** File size exceeds the per-category limit. */
export class FileTooLargeError extends StorageError {
  readonly errorCode = 'FILE_TOO_LARGE';
  readonly retryable = false;
  constructor(
    public readonly actualBytes: number,
    public readonly limitBytes: number,
    public readonly category: string,
  ) {
    const actualMb = (actualBytes / 1024 / 1024).toFixed(1);
    const limitMb  = (limitBytes  / 1024 / 1024).toFixed(1);
    super(
      `[StorageModule] File (${actualMb} MB) exceeds the ${category} limit of ${limitMb} MB.`,
    );
  }
}

/** File extension is blocked (dangerous or out-of-scope). */
export class UnsafeExtensionError extends StorageError {
  readonly errorCode = 'UNSAFE_EXTENSION';
  readonly retryable = false;
  constructor(public readonly extension: string) {
    super(`[StorageModule] File extension ".${extension}" is not allowed.`);
  }
}

/** Declared MIME type doesn't match detected magic bytes. */
export class MimeMismatchError extends StorageError {
  readonly errorCode = 'MIME_EXTENSION_MISMATCH';
  readonly retryable = false;
  constructor(
    public readonly declared: string,
    public readonly detected: string,
  ) {
    super(
      `[StorageModule] Declared MIME "${declared}" does not match ` +
      `detected file signature "${detected}". Possible file spoofing.`,
    );
  }
}

/** File bytes could not be read or appear corrupt. */
export class CorruptFileError extends StorageError {
  readonly errorCode = 'CORRUPT_OR_UNREADABLE';
  readonly retryable = false;
  constructor(cause?: unknown) {
    super('[StorageModule] File could not be read. It may be corrupt.', cause);
  }
}

// ─── Adapter / Storage Errors ─────────────────────────────────────────────────

/** R2 / S3 adapter returned an error on upload. */
export class StorageUploadError extends StorageError {
  readonly errorCode = 'UPLOAD_FAILED';
  readonly retryable = true;
  constructor(
    public readonly key: string,
    cause?: unknown,
  ) {
    super(`[StorageModule] Upload failed for key "${key}": ${String(cause)}`, cause);
  }
}

/** R2 / S3 adapter returned an error on delete. */
export class StorageDeleteError extends StorageError {
  readonly errorCode = 'DELETE_FAILED';
  readonly retryable = true;
  constructor(
    public readonly key: string,
    cause?: unknown,
  ) {
    super(`[StorageModule] Delete failed for key "${key}": ${String(cause)}`, cause);
  }
}

/** getSignedUrl() failed. */
export class SignedUrlError extends StorageError {
  readonly errorCode = 'SIGNED_URL_FAILED';
  readonly retryable = false;
  constructor(
    public readonly key: string,
    cause?: unknown,
  ) {
    super(`[StorageModule] Failed to generate signed URL for key "${key}": ${String(cause)}`, cause);
  }
}

/** HeadObject failed — key does not exist or access denied. */
export class KeyNotFoundError extends StorageError {
  readonly errorCode = 'KEY_NOT_FOUND';
  readonly retryable = false;
  constructor(public readonly key: string) {
    super(`[StorageModule] Object not found: "${key}".`);
  }
}

/** CopyObject / moveObject operation failed. */
export class StorageCopyError extends StorageError {
  readonly errorCode = 'COPY_FAILED';
  readonly retryable = true;
  constructor(source: string, destination: string, cause?: unknown) {
    super(
      `[StorageModule] Copy from "${source}" to "${destination}" failed: ${String(cause)}`,
      cause,
    );
  }
}

/** Storage backend is unreachable. */
export class StorageUnavailableError extends StorageError {
  readonly errorCode = 'STORAGE_UNAVAILABLE';
  readonly retryable = true;
  constructor(cause?: unknown) {
    super('[StorageModule] Storage backend is unavailable.', cause);
  }
}

/** Module configuration is invalid. */
export class StorageConfigError extends StorageError {
  readonly errorCode = 'CONFIG_ERROR';
  readonly retryable = false;
  constructor(field: string, reason: string) {
    super(`[StorageModule] Invalid configuration: "${field}" — ${reason}.`);
  }
}

// ─── All retries exhausted ────────────────────────────────────────────────────

export class StorageMaxRetriesError extends StorageError {
  readonly errorCode = 'MAX_RETRIES_EXCEEDED';
  readonly retryable = false;
  constructor(
    public readonly operation: string,
    public readonly attempts: number,
    cause?: unknown,
  ) {
    super(
      `[StorageModule] "${operation}" failed after ${attempts} attempts.`,
      cause,
    );
  }
}

// ─── Type guards ──────────────────────────────────────────────────────────────

export function isStorageError(e: unknown): e is StorageError {
  return e instanceof StorageError;
}

export function isRetryableStorageError(e: unknown): boolean {
  return isStorageError(e) && e.retryable;
}
