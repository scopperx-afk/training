
// ─── Queue Name ───────────────────────────────────────────────────────────────

export const STORAGE_QUEUE_NAME = 'storage.processing' as const;

// ─── Job Names ────────────────────────────────────────────────────────────────

export const STORAGE_JOB_NAMES = {
  IMAGE_OPTIMIZE: 'storage:image:optimize',
  THUMBNAIL:      'storage:image:thumbnail',
  VIRUS_SCAN:     'storage:virus:scan',
  CDN_INVALIDATE: 'storage:cdn:invalidate',
  CLEANUP:        'storage:cleanup',
} as const;

export type StorageJobName = (typeof STORAGE_JOB_NAMES)[keyof typeof STORAGE_JOB_NAMES];

// ─── Job Payloads ─────────────────────────────────────────────────────────────


export interface ImageOptimizeJobPayload {
  key:           string;
  bucket:        string;
  mimeType:      string;
  preset:        string;
  replaceOriginal: boolean;
  requestId?:    string;
  correlationId?: string;
}

export interface ThumbnailJobPayload {
  key:           string;
  bucket:        string;
  mimeType:      string;
  thumbnailKey:  string;
  width:         number;
  height:        number;
  format:        string;
  quality:       number;
  requestId?:    string;
  correlationId?: string;
}

export interface VirusScanJobPayload {
  key:           string;
  bucket:        string;
  mimeType:      string;
  size:          number;
  hash?:         string;

  onInfected:    'delete' | 'quarantine' | 'notify';
  requestId?:    string;
  correlationId?: string;
}

export interface CdnInvalidateJobPayload {
  urls:          string[];
  reason:        'delete' | 'replace' | 'move';
  requestId?:    string;
  correlationId?: string;
}

export interface StorageCleanupJobPayload {
  mode:     'expired' | 'soft-deleted' | 'orphaned-multipart';
  olderThanDays?: number;
}

export type StorageJobPayload =
  | ImageOptimizeJobPayload
  | ThumbnailJobPayload
  | VirusScanJobPayload
  | CdnInvalidateJobPayload
  | StorageCleanupJobPayload;
