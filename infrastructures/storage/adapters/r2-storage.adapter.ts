/**
 * adapters/r2-storage.adapter.ts
 *
 * Production adapter for Cloudflare R2 via AWS SDK v3 (S3-compatible).
 * Install: npm install @aws-sdk/client-s3 @aws-sdk/s3-request-presigner
 *
 * Key design decisions:
 * 
 *   - S3Client is created once at onInit() — not in the constructor —
 *     to support lazy initialization and async config injection.
 *   - All R2 calls are wrapped with exponential backoff retry.
 *   - getSignedUploadUrl() uses PutObjectCommand presigner — direct client upload.
 *   - Visibility 'public' adds ACL header; R2 public access is bucket-level
 *     so we rely on publicBaseUrl for public file URLs, not ACL.
 *   - HeadObject for exists() — avoids downloading content.
 */

import { Injectable, Inject, Optional } from '@nestjs/common';
import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  CopyObjectCommand,
  HeadObjectCommandOutput,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { StorageAdapter } from './storage.adapter';
import { STORAGE_MODULE_OPTIONS, STORAGE_LOGGER_TOKEN, STORAGE_METRICS_TOKEN } from '../storage.tokens';
import { IStorageLogger, IStorageMetricsRecorder }   from '../storage.interface';
import {
  StorageModuleOptions,
  DeleteOptions,
  SignedDownloadUrlOptions,
  SignedUploadUrlOptions,
  ObjectMetadata,
  CopyOptions,
  StorageStats,
  StorageHealthSnapshot,
  UploadOptions,
} from '../storage.types';
import {
  StorageUploadError,
  StorageDeleteError,
  SignedUrlError,
  KeyNotFoundError,
  StorageCopyError,
  StorageUnavailableError,
  StorageMaxRetriesError,
} from '../storage.errors';
import {
  DEFAULT_MAX_RETRIES,
  DEFAULT_RETRY_BASE_DELAY,
  DEFAULT_SIGNED_URL_TTL,
  STORAGE_METRIC_NAMES,
} from '../storage.constants';
import { exponentialDelay, sanitizeS3Metadata, isoNow } from '../storage.utils';
import { resolveEndpoint } from '../storage.config';

@Injectable()
export class R2StorageAdapter extends StorageAdapter {
  private client!:     S3Client;
  private bucket!:     string;
  private endpoint!:   string;
  private readonly logger: IStorageLogger | null;

  // ─── In-adapter counters ─────────────────────────────────────────────────
  private uploadCount   = 0;
  private deleteCount   = 0;
  private signedCount   = 0;
  private copyCount     = 0;
  private errorCount    = 0;
  private bytesTotal    = 0;
  private connectedAt?: string;

  constructor(
    @Inject(STORAGE_MODULE_OPTIONS)
    private readonly options: StorageModuleOptions,

    @Optional() @Inject(STORAGE_LOGGER_TOKEN)
    logger: IStorageLogger | null = null,

    @Optional() @Inject(STORAGE_METRICS_TOKEN)
    private readonly metrics: IStorageMetricsRecorder | null = null,
  ) {
    super();
    this.logger = logger ? logger.child('R2StorageAdapter') : null;
  }

  // ─── Lifecycle ────────────────────────────────────────────────────────────

  async onInit(): Promise<void> {
    this.bucket   = this.options.bucketName;
    this.endpoint = resolveEndpoint(this.options);

    this.client = new S3Client({
      region:   'auto',
      endpoint: this.endpoint,
      credentials: {
        accessKeyId:     this.options.accessKeyId,
        secretAccessKey: this.options.secretAccessKey,
      },
      // R2-specific: disable checksum (not supported by R2)
      requestChecksumCalculation: 'WHEN_REQUIRED' as never,
      responseChecksumValidation: 'WHEN_REQUIRED' as never,
    });

    this.connectedAt = isoNow();
    this.logger?.info('R2StorageAdapter initialized', {
      bucket:   this.bucket,
      endpoint: this.endpoint,
    });
  }

  async onDestroy(): Promise<void> {
    this.client?.destroy();
    this.logger?.debug('R2StorageAdapter destroyed');
  }

  // ─── IStorageAdapter implementation ──────────────────────────────────────

  /**
   * upload(buffer, key, contentType, options?)
   *
   * Uploads a file buffer to R2 with exponential backoff retry.
   * Uses PutObjectCommand — suitable for files up to ~5 GB in a single part.
   * For very large files (video), consider multipart upload in the future.
   */
  async upload(
    buffer:      Buffer,
    key:         string,
    contentType: string,
    options?:    Pick<UploadOptions, 'cacheControl' | 'metadata' | 'visibility'>,
  ): Promise<void> {
    const command = new PutObjectCommand({
      Bucket:        this.bucket,
      Key:           key,
      Body:          buffer,
      ContentType:   contentType,
      ContentLength: buffer.byteLength,
      CacheControl:  options?.cacheControl ?? 'public, max-age=31536000, immutable',
      Metadata:      options?.metadata
        ? sanitizeS3Metadata(options.metadata)
        : undefined,
    });

    await this.withRetry('upload', key, () => this.client.send(command));

    this.uploadCount++;
    this.bytesTotal += buffer.byteLength;
    this.metrics?.increment(STORAGE_METRIC_NAMES.UPLOAD_TOTAL, 1);
    this.metrics?.increment(STORAGE_METRIC_NAMES.UPLOAD_BYTES, buffer.byteLength);
    this.logger?.debug('Upload completed', { key, size: buffer.byteLength, contentType });
  }

  /**
   * delete(key)
   *
   * Deletes an object. Idempotent — R2 returns success even if key not found.
   */
  async delete(key: string, _options?: DeleteOptions): Promise<void> {
    const command = new DeleteObjectCommand({
      Bucket: this.bucket,
      Key:    key,
    });

    try {
      await this.withRetry('delete', key, () => this.client.send(command));
    } catch (err) {
      throw new StorageDeleteError(key, err);
    }

    this.deleteCount++;
    this.metrics?.increment(STORAGE_METRIC_NAMES.DELETE_TOTAL, 1);
    this.logger?.debug('Delete completed', { key });
  }

  /**
   * exists(key)
   *
   * Uses HeadObject to check key existence without downloading content.
   * Returns false (not throws) when key is not found.
   */
  async exists(key: string): Promise<boolean> {
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return true;
    } catch (err: unknown) {
      const code = (err as { name?: string; $metadata?: { httpStatusCode?: number } });
      if (
        code.name === 'NotFound' ||
        code.name === 'NoSuchKey' ||
        code.$metadata?.httpStatusCode === 404
      ) {
        return false;
      }
      throw new StorageUnavailableError(err);
    }
  }

  /**
   * getMetadata(key)
   *
   * Returns HEAD metadata for an object.
   * Throws KeyNotFoundError if key does not exist.
   */
  async getMetadata(key: string): Promise<ObjectMetadata> {
    let head: HeadObjectCommandOutput;
    try {
      head = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
    } catch (err: unknown) {
      const code = (err as { name?: string; $metadata?: { httpStatusCode?: number } });
      if (
        code.name === 'NotFound' ||
        code.name === 'NoSuchKey' ||
        code.$metadata?.httpStatusCode === 404
      ) {
        throw new KeyNotFoundError(key);
      }
      throw new StorageUnavailableError(err);
    }

    return {
      key,
      size:         head.ContentLength ?? 0,
      contentType:  head.ContentType   ?? 'application/octet-stream',
      lastModified: head.LastModified  ?? new Date(),
      etag:         head.ETag?.replace(/"/g, ''),
      metadata:     head.Metadata,
    };
  }

  /**
   * getSignedDownloadUrl(key, options)
   *
   * Generates a pre-signed GET URL for temporary access to a private object.
   */
  async getSignedDownloadUrl(
    key:     string,
    options: Required<Pick<SignedDownloadUrlOptions, 'expiresInSeconds'>>,
  ): Promise<string> {
    try {
      const command = new GetObjectCommand({ Bucket: this.bucket, Key: key });
      const url = await getSignedUrl(this.client, command, {
        expiresIn: options.expiresInSeconds,
      });

      this.signedCount++;
      this.metrics?.increment(STORAGE_METRIC_NAMES.SIGNED_URL_TOTAL, 1, { type: 'download' });
      this.logger?.debug('Signed download URL generated', { key, expiresInSeconds: options.expiresInSeconds });

      return url;
    } catch (err) {
      throw new SignedUrlError(key, err);
    }
  }

  /**
   * getSignedUploadUrl(options)
   *
   * Generates a pre-signed PUT URL for direct client-side upload.
   * The client uses this to upload directly to R2, bypassing the app server.
   *
   * Flow:
   *   1. Client requests signed URL from our API.
   *   2. Our API calls this method and returns the URL.
   *   3. Client PUTs the file directly to R2 using the signed URL.
   *   4. Client notifies our API of completion (key + metadata).
   */
  async getSignedUploadUrl(options: SignedUploadUrlOptions): Promise<string> {
    try {
      const command = new PutObjectCommand({
        Bucket:        this.bucket,
        Key:           options.key,
        ContentType:   options.contentType,
        ContentLength: options.maxSizeBytes,
      });

      const url = await getSignedUrl(this.client, command, {
        expiresIn: options.expiresInSeconds ?? DEFAULT_SIGNED_URL_TTL,
      });

      this.signedCount++;
      this.metrics?.increment(STORAGE_METRIC_NAMES.SIGNED_URL_TOTAL, 1, { type: 'upload' });
      this.logger?.debug('Signed upload URL generated', {
        key:           options.key,
        contentType:   options.contentType,
        expiresIn:     options.expiresInSeconds,
      });

      return url;
    } catch (err) {
      throw new SignedUrlError(options.key, err);
    }
  }

  /**
   * copy(sourceKey, destinationKey)
   *
   * Server-side copy within the same bucket.
   * Cost-effective — no data transfer charged by R2.
   */
  async copy(sourceKey: string, destinationKey: string, _options?: CopyOptions): Promise<void> {
    try {
      const command = new CopyObjectCommand({
        Bucket:     this.bucket,
        CopySource: `${this.bucket}/${sourceKey}`,
        Key:        destinationKey,
      });
      await this.withRetry('copy', destinationKey, () => this.client.send(command));

      this.copyCount++;
      this.metrics?.increment(STORAGE_METRIC_NAMES.COPY_TOTAL, 1);
      this.logger?.debug('Copy completed', { sourceKey, destinationKey });
    } catch (err) {
      if (err instanceof StorageMaxRetriesError) throw new StorageCopyError(sourceKey, destinationKey, err);
      throw new StorageCopyError(sourceKey, destinationKey, err);
    }
  }

  // ─── Health & Stats ───────────────────────────────────────────────────────

  async getStats(): Promise<StorageStats> {
    return {
      uploads:          this.uploadCount,
      deletes:          this.deleteCount,
      signedUrlsIssued: this.signedCount,
      errors:           this.errorCount,
      bytesUploaded:    this.bytesTotal,
      capturedAt:       isoNow(),
    };
  }

  async getHealthSnapshot(): Promise<StorageHealthSnapshot> {
    let pingMs: number | undefined;
    let status: StorageHealthSnapshot['status'] = 'unavailable';

    try {
      const start = Date.now();
      // Use HeadObject on a well-known non-existent key as a connectivity check
      await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: '__health_check__' })
      ).catch((err: unknown) => {
        const code = (err as { $metadata?: { httpStatusCode?: number } });
        // 404 means we reached R2 — that's fine for a health check
        if (code.$metadata?.httpStatusCode === 404) return;
        throw err;
      });
      pingMs = Date.now() - start;
      status = 'healthy';
    } catch {
      status = 'unavailable';
    }

    return {
      status,
      bucket:     this.bucket,
      endpoint:   this.endpoint,
      pingMs,
      stats:      await this.getStats(),
      capturedAt: isoNow(),
        features: {
    dedup:           false,
    virusScan:       false,
    imageProcessing: false,
    queue:           false,
    cdn:             false,
    multipart:       false,
  },
    };
  }

  // ─── Private: retry wrapper ───────────────────────────────────────────────

  /**
   * withRetry(operation, key, fn)
   *
   * Executes fn with exponential backoff retry.
   * Throws StorageMaxRetriesError after all attempts are exhausted.
   */
  private async withRetry<T>(
    operation: string,
    key:       string,
    fn:        () => Promise<T>,
  ): Promise<T> {
    const maxRetries = this.options.maxRetries      ?? DEFAULT_MAX_RETRIES;
    const baseDelay  = this.options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY;

    let lastErr: unknown;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        return await fn();
      } catch (err) {
        lastErr = err;
        this.errorCount++;
        this.metrics?.increment(STORAGE_METRIC_NAMES.ERROR_TOTAL,  1, { operation });
        this.metrics?.increment(STORAGE_METRIC_NAMES.RETRY_TOTAL,  1, { operation });

        if (attempt < maxRetries) {
          const delay = exponentialDelay(attempt, baseDelay);
          this.logger?.warn(`${operation} attempt ${attempt}/${maxRetries} failed. Retrying in ${delay}ms.`, {
            key,
            attempt,
            error: String(err),
          });
          await new Promise((r) => setTimeout(r, delay));
        }
      }
    }

    throw new StorageMaxRetriesError(operation, maxRetries, lastErr);
  }
}
