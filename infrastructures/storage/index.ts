
// ─── Module ───────────────────────────────────────────────────────────────────
export { StorageModule }                          from './storage.module';
export type { StorageModuleAsyncOptions }         from './storage.module';

// ─── Core service ─────────────────────────────────────────────────────────────
export { StorageService, StorageInfectedFileError } from './storage.service';

// ─── Adapters ────────────────────────────────────────────────────────────────
export { StorageAdapter }                         from './adapters/storage.adapter';
export { R2StorageAdapter }                       from './adapters/r2-storage.adapter';

// ─── Base file object ─────────────────────────────────────────────────────────
export { BaseFileObject }                         from './base-file-object';
export type { IFileObjectInit }                   from './base-file-object';

// ─── Validator ────────────────────────────────────────────────────────────────
export { StorageUploadValidator }                 from './storage-upload.validator';

// ─── Health ───────────────────────────────────────────────────────────────────
export { StorageHealthIndicator }                 from './storage.health';
export type { StorageHealthOptions }              from './storage.health';

// ─── Metrics ─────────────────────────────────────────────────────────────────
export { StorageMetricsService }                  from './storage.metrics';

// ─── Tokens ───────────────────────────────────────────────────────────────────
export {
  STORAGE_MODULE_OPTIONS, STORAGE_ADAPTER_TOKEN,
  STORAGE_LOGGER_TOKEN, STORAGE_EVENTS_TOKEN,
  STORAGE_CACHE_TOKEN, STORAGE_METRICS_TOKEN,
  STORAGE_CDN_TOKEN, STORAGE_VIRUS_SCAN_TOKEN,
  STORAGE_QUEUE_TOKEN,
}                                                 from './storage.tokens';

// ─── Types ────────────────────────────────────────────────────────────────────
export type {
  FileCategory, FileVisibility,
  UploadOptions, DeleteOptions,
  SignedDownloadUrlOptions, SignedUploadUrlOptions,
  SignedDownloadUrlResult, SignedUploadUrlResult,
  ObjectMetadata, CopyOptions,
  StorageStats, StorageHealthSnapshot,
  StorageModuleOptions,
  ValidationInput, ValidationResult, StorageValidationError,
  IFileObject,
}                                                 from './storage.types';

// ─── Interfaces ───────────────────────────────────────────────────────────────
export type {
  IStorageAdapter, IStorageLogger,
  IStorageEventPublisher, IStorageCacheService, IStorageMetricsRecorder,
}                                                 from './storage.interface';

// ─── Errors ───────────────────────────────────────────────────────────────────
export {
  StorageError,
  EmptyFileError, UnsupportedMimeTypeError, FileTooLargeError,
  UnsafeExtensionError, MimeMismatchError, CorruptFileError,
  StorageUploadError, StorageDeleteError, SignedUrlError,
  KeyNotFoundError, StorageCopyError, StorageUnavailableError,
  StorageConfigError, StorageMaxRetriesError,
  isStorageError, isRetryableStorageError,
}                                                 from './storage.errors';

// ─── Config ───────────────────────────────────────────────────────────────────
export { storageConfigFactory, validateStorageConfig, resolveEndpoint } from './storage.config';

// ─── Constants ────────────────────────────────────────────────────────────────
export {
  DEFAULT_MAX_FILE_SIZE_BYTES, DEFAULT_ALLOWED_MIME_TYPES,
  MIME_TO_EXTENSION, SAFE_EXTENSIONS, BLOCKED_EXTENSIONS,
  DEFAULT_SIGNED_URL_TTL, STORAGE_EVENT_NAMES, STORAGE_METRIC_NAMES,
}                                                 from './storage.constants';

// ─── Utils ────────────────────────────────────────────────────────────────────
export {
  computeSha256, buildStorageKey, buildPublicUrl,
  mimeToExtension, extractExtension, isSafeExtension, isBlockedExtension,
  normalizeMimeType, categoryFromMime, sanitizeS3Metadata,
  exponentialDelay, isoNow,
}                                                 from './storage.utils';
export type { KeyBuilderOptions }                 from './storage.utils';

// ─── ❶ Multipart upload ──────────────────────────────────────────────────────
export { StorageMultipartService }                from './multipart/storage-multipart.service';
export {
  MultipartSessionNotFoundError,
  MultipartPartSizeError,
  MultipartMaxPartsError,
}                                                 from './multipart/storage-multipart.service';
export type {
  MultipartSession,
  UploadedPart,
  InitiateMultipartOptions,
  InitiateMultipartResult,
  UploadPartResult,
  CompleteMultipartResult,
}                                                 from './multipart/storage-multipart.types';
export {
  MULTIPART_MIN_PART_SIZE,
  MULTIPART_MAX_PART_SIZE,
  MULTIPART_MAX_PARTS,
  MULTIPART_SESSION_TTL_SECONDS,
}                                                 from './multipart/storage-multipart.types';

// ─── ❷ Deduplication ─────────────────────────────────────────────────────────
export { StorageDedupService }                    from './deduplication/storage-dedup.service';
export type {
  DedupRecord,
  DedupCheckResult,
  DedupConfig,
}                                                 from './deduplication/storage-dedup.service';

// ─── ❸ CDN invalidation ──────────────────────────────────────────────────────
export type { ICdnAdapter, CdnPurgeResult }       from './cdn/storage-cdn.interface';
export {
  CloudflareCdnAdapter,
  NoOpCdnAdapter,
  CLOUDFLARE_CDN_CONFIG,
}                                                 from './cdn/cloudflare-cdn.adapter';
export type { CloudflareCdnConfig }               from './cdn/cloudflare-cdn.adapter';

// ─── ❹ Image processing ──────────────────────────────────────────────────────
export { StorageImageProcessorService }           from './image-processing/storage-image-processor.service';
export {
  IMAGE_PRESETS,
  DEFAULT_THUMBNAIL_CONFIG,
}                                                 from './image-processing/storage-image-processor.types';
export type {
  ImageOperation,
  ImageProcessingPipeline,
  ImageProcessingResult,
  ThumbnailConfig,
  ImageFormat,
  ResizeOperation,
  CompressOperation,
  ConvertOperation,
}                                                 from './image-processing/storage-image-processor.types';

// ─── ❺ Background queue ───────────────────────────────────────────────────────
export { StorageQueueService }                    from './queue/storage-queue.service';
export { STORAGE_QUEUE_TOKEN as QUEUE_TOKEN_ALIAS } from './queue/storage-queue.service';
export {
  STORAGE_QUEUE_NAME,
  STORAGE_JOB_NAMES,
}                                                 from './queue/storage-queue.jobs';
export type {
  ImageOptimizeJobPayload,
  ThumbnailJobPayload,
  VirusScanJobPayload,
  CdnInvalidateJobPayload,
  StorageCleanupJobPayload,
  StorageJobPayload,
  StorageJobName,
}                                                 from './queue/storage-queue.jobs';

// ─── ❻ Virus scanning ─────────────────────────────────────────────────────────
export {
  NoOpVirusScanAdapter,
  ClamAvVirusScanAdapter,
  STORAGE_VIRUS_SCAN_TOKEN as VIRUS_SCAN_TOKEN_ALIAS,
  CLAMAV_CONFIG,
}                                                 from './virus-scan/storage-virus-scan.interface';
export type {
  IVirusScanAdapter,
  VirusScanResult,
  ClamAvConfig,
}                                                 from './virus-scan/storage-virus-scan.interface';
