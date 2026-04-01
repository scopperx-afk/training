import {
  UploadOptions, DeleteOptions, SignedDownloadUrlOptions, SignedUploadUrlOptions,
  SignedDownloadUrlResult, SignedUploadUrlResult, ObjectMetadata, CopyOptions,
  StorageStats, StorageHealthSnapshot, IFileObject,
} from './storage.types';

// ─── Core Adapter Contract ────────────────────────────────────────────────────

export interface IStorageAdapter {
  upload(
    buffer:      Buffer,
    key:         string,
    contentType: string,
    options?:    Pick<UploadOptions, 'cacheControl' | 'metadata' | 'visibility'>,
  ): Promise<void>;

  delete(key: string, options?: DeleteOptions): Promise<void>;

  exists(key: string): Promise<boolean>;

  getMetadata(key: string): Promise<ObjectMetadata>;

  getSignedDownloadUrl(
    key:     string,
    options: Required<Pick<SignedDownloadUrlOptions, 'expiresInSeconds'>>,
  ): Promise<string>;

  getSignedUploadUrl(options: SignedUploadUrlOptions): Promise<string>;

  copy(sourceKey: string, destinationKey: string, options?: CopyOptions): Promise<void>;

  getStats(): Promise<StorageStats>;

  getHealthSnapshot(): Promise<StorageHealthSnapshot>;

  onInit?(): void | Promise<void>;

  onDestroy?(): void | Promise<void>;
}

// ─── Logger Interface ─────────────────────────────────────────────────────────

export interface IStorageLogger {
  info(message: string,  metadata?: Record<string, unknown>): void;
  warn(message: string,  metadata?: Record<string, unknown>): void;
  error(message: string, error?: unknown, metadata?: Record<string, unknown>): void;
  debug(message: string, metadata?: Record<string, unknown>): void;
  child(context: string): IStorageLogger;
}

// ─── Events Interface ─────────────────────────────────────────────────────────


export interface IStorageEventPublisher {
  publish(event: {
    eventId:        string;
    eventName:      string;
    occurredAt:     string;
    source:         string;
    version:        number;
    payload:        unknown;
    correlationId?: string;
    requestId?:     string;
  }): Promise<void>;
}

// ─── Cache Interface ──────────────────────────────────────────────────────────
export interface IStorageCacheService {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T, options?: { ttlSeconds?: number }): Promise<unknown>;
}

// ─── Metrics Interface ────────────────────────────────────────────────────────

export interface IStorageMetricsRecorder {
  increment(metric: string, value?: number, labels?: Record<string, string>): void;
  timing(metric: string, durationMs: number, labels?: Record<string, string>): void;
  gauge(metric: string, value: number, labels?: Record<string, string>): void;
}
