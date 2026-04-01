import {
  Injectable, Inject, Optional,
  OnApplicationBootstrap, OnApplicationShutdown,
} from '@nestjs/common';
import { randomUUID }                      from 'crypto';
import { Readable }                        from 'stream';

import { StorageAdapter }                  from './adapters/storage.adapter';
import { StorageUploadValidator }          from './storage-upload.validator';
import { BaseFileObject }                  from './base-file-object';
import { StorageMetricsService }           from './storage.metrics';
import { StorageDedupService }             from './deduplication/storage-dedup.service';
import { StorageImageProcessorService }    from './image-processing/storage-image-processor.service';
import { StorageQueueService }             from './queue/storage-queue.service';
import {
  IVirusScanAdapter,
  STORAGE_VIRUS_SCAN_TOKEN,
} from './virus-scan/storage-virus-scan.interface';
import { ICdnAdapter } from './cdn/storage-cdn.interface';
import {
  STORAGE_MODULE_OPTIONS,
  STORAGE_LOGGER_TOKEN,
  STORAGE_EVENTS_TOKEN,
  STORAGE_CACHE_TOKEN,
  STORAGE_CDN_TOKEN,
} from './storage.tokens';
import {
  IStorageLogger,
  IStorageEventPublisher,
  IStorageCacheService,
} from './storage.interface';
import {
  StorageModuleOptions,
  UploadOptions,
  DeleteOptions,
  SignedDownloadUrlOptions,
  SignedUploadUrlOptions,
  SignedDownloadUrlResult,
  SignedUploadUrlResult,
  ObjectMetadata,
  CopyOptions,
  StorageHealthSnapshot,
  StorageStats,
  IFileObject,
} from './storage.types';
import {
  DEFAULT_SIGNED_URL_TTL,
  DEFAULT_ALLOWED_MIME_TYPES,
  DEFAULT_MAX_FILE_SIZE_BYTES,
  STORAGE_CACHE_PREFIX_SIGNED_URL,
  STORAGE_CACHE_PREFIX_METADATA,
  STORAGE_EVENT_NAMES,
} from './storage.constants';
import {
  computeSha256,
  buildStorageKey,
  buildPublicUrl,
  mimeToExtension,
  categoryFromMime,
  normalizeMimeType,
  isoNow,
} from './storage.utils';
import {
  EmptyFileError,
  UnsupportedMimeTypeError,
  FileTooLargeError,
  UnsafeExtensionError,
  MimeMismatchError,
  StorageUploadError,
} from './storage.errors';

// ─── Virus scan error ─────────────────────────────────────────────────────────

export class StorageInfectedFileError extends Error {
  constructor(public readonly threat: string) {
    super(`[StorageModule] File rejected: virus/malware detected — ${threat}`);
    this.name = 'StorageInfectedFileError';
  }
}

// ─── Service ──────────────────────────────────────────────────────────────────

@Injectable()
export class StorageService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly validator:         StorageUploadValidator;
  private readonly logger:            IStorageLogger | null;
  private readonly defaultTtl:        number;
  private readonly defaultVisibility: 'public' | 'private';

  constructor(
    private readonly adapter:         StorageAdapter,

    @Optional() @Inject(STORAGE_MODULE_OPTIONS)
    private readonly options:         StorageModuleOptions = {} as StorageModuleOptions,

    @Optional() @Inject(STORAGE_LOGGER_TOKEN)
    logger:                           IStorageLogger | null = null,

    @Optional() @Inject(STORAGE_EVENTS_TOKEN)
    private readonly events:          IStorageEventPublisher | null = null,

    @Optional() @Inject(STORAGE_CACHE_TOKEN)
    private readonly cache:           IStorageCacheService | null = null,

    @Optional()
    private readonly metrics:         StorageMetricsService | null = null,

    @Optional()
    private readonly dedup:           StorageDedupService | null = null,

    @Optional()
    private readonly imageProcessor:  StorageImageProcessorService | null = null,

    @Optional()
    private readonly storageQueue:    StorageQueueService | null = null,

    @Optional() @Inject(STORAGE_VIRUS_SCAN_TOKEN)
    private readonly virusScanner:    IVirusScanAdapter | null = null,

    @Optional() @Inject(STORAGE_CDN_TOKEN)
    private readonly cdn:             ICdnAdapter | null = null,
  ) {
    this.logger            = logger ? logger.child('StorageService') : null;
    this.defaultTtl        = options.signedUrlExpiresInSeconds ?? DEFAULT_SIGNED_URL_TTL;
    this.defaultVisibility = options.defaultVisibility ?? 'private';
    this.validator         = new StorageUploadValidator({
      allowedMimeTypes: options.allowedMimeTypes,
      maxFileSizeBytes: options.maxFileSizeBytes,
    });
  }

  // ─── Lifecycle ────────────────────────────────────────────────────────────

  async onApplicationBootstrap(): Promise<void> {
    await this.adapter.onInit?.();
    this.logger?.info('StorageService ready', {
      bucket:         this.options.bucketName,
      visibility:     this.defaultVisibility,
      dedup:          this.dedup?.isEnabled() ?? false,
      imageProcessor: this.imageProcessor?.isAvailable() ?? false,
      virusScan:      this.virusScanner?.scannerName ?? 'none',
      queue:          this.storageQueue?.isConnected() ?? false,
      cdn:            this.cdn !== null,
    });
  }

  async onApplicationShutdown(): Promise<void> {
    this.logger?.debug('StorageService shutting down');
    await this.adapter.onDestroy?.();
  }

  // ─── Upload ───────────────────────────────────────────────────────────────

  async upload(
    file: {
      buffer:       Buffer;
      mimetype:     string;
      size:         number;
      originalname: string;
    },
    options: UploadOptions = {},
  ): Promise<IFileObject> {
    return this.uploadBuffer(
      file.buffer,
      {
        ...options,
        contentType: options.contentType ?? file.mimetype,
        metadata: {
          originalName: file.originalname,
          ...options.metadata,
        },
      },
      file.size,
      file.originalname,
    );
  }

  async uploadBuffer(
    rawBuffer:     Buffer,
    options:       UploadOptions = {},
    size?:         number,
    originalName?: string,
  ): Promise<IFileObject> {
    const start    = Date.now();
    const fileSize = size ?? rawBuffer.byteLength;

    this.logger?.debug('Upload started', {
      contentType:   options.contentType,
      size:          fileSize,
      namespace:     options.namespace,
      folder:        options.folder,
      requestId:     options.requestId,
      correlationId: options.correlationId,
    });

    // ── 1. Validate ──────────────────────────────────────────────────────────
    const validation = await this.validator.validate({
      buffer:       rawBuffer,
      mimeType:     options.contentType,
      size:         fileSize,
      originalName,
    });

    if (!validation.isValid) {
      this.metrics?.recordValidationFailure(validation.errorCode ?? 'UNKNOWN');
      this.throwValidationError(validation, options.contentType ?? 'unknown', fileSize);
    }

    const mime     = validation.normalizedMime!;
    const category = validation.detectedCategory!;
    const ext      = validation.extension!;

    // ── 2. Compute hash ──────────────────────────────────────────────────────
    const computeHash = options.computeHash !== false;
    const hash        = computeHash ? computeSha256(rawBuffer) : undefined;

    // ── 3. Dedup check ───────────────────────────────────────────────────────
    if (!options.skipDedup && hash && this.dedup?.isEnabled()) {
      const dedupResult = await this.dedup.check(hash, options.dedupScope ?? options.namespace);

      if (dedupResult.isDuplicate && dedupResult.existing) {
        const existing = dedupResult.existing;
        this.logger?.info('Duplicate file — returning existing', {
          hash: hash.slice(0, 16) + '...',
          key:  existing.key,
        });

        return new BaseFileObject({
          key:       existing.key,
          bucket:    existing.bucket,
          url:       existing.url,
          publicUrl: existing.publicUrl,
          mimeType:  existing.mimeType,
          size:      existing.size,
          extension: mimeToExtension(existing.mimeType),
          category,
          isPublic:  !!existing.publicUrl,
          hash,
          metadata:  { ...options.metadata, isDuplicate: 'true' },
        }) as unknown as IFileObject;
      }
    }

    // ── 4. Pre-upload virus scan ──────────────────────────────────────────────
    const scanMode = options.virusScanMode
      ?? this.options.virusScan?.mode
      ?? 'disabled';

    if (scanMode === 'pre' && this.virusScanner) {
      this.logger?.debug('Running pre-upload virus scan', {
        scanner: this.virusScanner.scannerName,
        size:    rawBuffer.byteLength,
      });

      const scanResult = await this.virusScanner.scan(rawBuffer, mime, originalName);

      if (!scanResult.isClean) {
        this.logger?.warn('Infected file rejected', {
          threat:    scanResult.threat,
          scanner:   scanResult.scannerName,
          requestId: options.requestId,
        });
        this.metrics?.recordError('virus-scan-blocked');
        throw new StorageInfectedFileError(scanResult.threat ?? 'Unknown');
      }

      this.logger?.debug('Virus scan passed', { scanner: scanResult.scannerName });
    }

    // ── 5. Image processing ───────────────────────────────────────────────────
    let processedBuffer = rawBuffer;
    let processedMime   = mime;
    let processedExt    = ext;
    let imageWidth:  number | undefined;
    let imageHeight: number | undefined;

    if (category === 'image' && this.imageProcessor?.isAvailable()) {
      const preset = options.imagePreset
        ?? this.options.imageProcessing?.defaultPreset;

      if (preset) {
        this.logger?.debug('Applying image processing preset', { preset });
        const result = await this.imageProcessor.processPreset(rawBuffer, preset as 'optimize');
        processedBuffer = result.buffer;
        processedMime   = result.mimeType;
        processedExt    = result.extension;
        imageWidth      = result.width;
        imageHeight     = result.height;
      } else {
        const meta  = await this.imageProcessor.getMetadata(rawBuffer);
        imageWidth  = meta.width;
        imageHeight = meta.height;
      }
    }

    // ── 6. Build key ──────────────────────────────────────────────────────────
    const key = options.key ?? buildStorageKey({
      category,
      mimeType:   processedMime,
      namespace:  options.namespace,
      folder:     options.folder,
      fileName:   options.fileName,
      keyPrefix:  this.options.keyPrefix,
    });

    const visibility = options.visibility ?? this.defaultVisibility;

    // ── 7. Upload to R2 ───────────────────────────────────────────────────────
    await this.adapter.upload(processedBuffer, key, processedMime, {
      visibility,
      cacheControl: options.cacheControl,
      metadata: {
        ...options.metadata,
        ...(hash            ? { 'content-sha256': hash }            : {}),
        ...(imageWidth      ? { width:  String(imageWidth) }        : {}),
        ...(imageHeight     ? { height: String(imageHeight) }       : {}),
        uploadedAt:    isoNow(),
        ...(options.requestId     ? { requestId:     options.requestId }     : {}),
        ...(options.correlationId ? { correlationId: options.correlationId } : {}),
      },
    });

    // ── 8. Build URLs ─────────────────────────────────────────────────────────
    const publicUrl = visibility === 'public' && this.options.publicBaseUrl
      ? buildPublicUrl(this.options.publicBaseUrl, key)
      : undefined;

    const url = publicUrl
      ?? `https://${this.options.accountId}.r2.cloudflarestorage.com/${this.options.bucketName}/${key}`;

    // ── 9. Register dedup ─────────────────────────────────────────────────────
    if (!options.skipDedup && hash && this.dedup?.isEnabled()) {
      const fileForDedup = {
        key, bucket: this.options.bucketName, url, publicUrl,
        mimeType: processedMime, size: processedBuffer.byteLength,
      };
      await this.dedup.register(hash, fileForDedup as IFileObject, options.dedupScope ?? options.namespace);
    }

    // ── 10. Thumbnail ─────────────────────────────────────────────────────────
    let thumbnailKey: string | undefined;
    let thumbnailUrl: string | undefined;

    const shouldThumbnail = category === 'image' && (
      options.generateThumbnail
      ?? this.options.imageProcessing?.autoThumbnail
      ?? false
    );

    if (shouldThumbnail && this.imageProcessor?.isAvailable()) {
      const thumbConfig = options.thumbnailConfig ?? {};
      thumbnailKey = this.imageProcessor.buildThumbnailKey(key);

      // S-C1 FIX: Compute thumbnailUrl synchronously NOW, before the
      // fire-and-forget upload, so the return value is always accurate.
      // The URL is deterministic (derived from key + publicBaseUrl) so
      // it does not depend on the upload succeeding.
      if (visibility === 'public' && this.options.publicBaseUrl && thumbnailKey) {
        thumbnailUrl = buildPublicUrl(this.options.publicBaseUrl, thumbnailKey);
      }

      // Generate and upload thumbnail (fire-and-forget — does not block response)
      const thumbOptions = {
        width:   thumbConfig.width  ?? this.options.imageProcessing?.thumbnailWidth  ?? 400,
        height:  thumbConfig.height ?? this.options.imageProcessing?.thumbnailHeight ?? 400,
        format:  (thumbConfig.format ?? this.options.imageProcessing?.thumbnailFormat ?? 'jpeg') as 'jpeg',
        quality: thumbConfig.quality ?? 80,
      };

      // Capture thumbnailKey for closure — it is non-null here
      const capturedThumbKey = thumbnailKey;
      this.imageProcessor.generateThumbnail(rawBuffer, thumbOptions).then((thumbResult) =>
        this.adapter.upload(thumbResult.buffer, capturedThumbKey, thumbResult.mimeType, {
          visibility,
          cacheControl: 'public, max-age=31536000, immutable',
        })
      ).then(() => {
        this.logger?.debug('Thumbnail uploaded', { thumbnailKey: capturedThumbKey });
      }).catch((err) => {
        // Thumbnail upload failure does NOT fail the parent upload.
        // The thumbnailUrl in the returned object will be a dead link until
        // a retry (e.g. via background queue) succeeds.
        this.logger?.error('Thumbnail upload failed (non-blocking)', err, {
          thumbnailKey: capturedThumbKey,
        });
        // If queue is available, dispatch a retry job
        if (this.storageQueue?.isConnected()) {
          const tempFileObj = new BaseFileObject({
            key, bucket: this.options.bucketName, url,
            mimeType: processedMime, size: processedBuffer.byteLength,
            extension: processedExt, category, isPublic: visibility === 'public',
          });
          void this.storageQueue.dispatchThumbnail(tempFileObj, capturedThumbKey, thumbOptions);
        }
      });
    }

    // ── 11. Background queue jobs ─────────────────────────────────────────────
    const fileObj = new BaseFileObject({
      key,
      bucket:     this.options.bucketName,
      url,
      publicUrl,
      mimeType:   processedMime,
      size:       processedBuffer.byteLength,
      extension:  processedExt,
      category,
      isPublic:   visibility === 'public',
      hash,
      metadata:   options.metadata,
    });

    if (this.storageQueue?.isConnected()) {
      if (scanMode === 'async' && this.virusScanner) {
        void this.storageQueue.dispatchVirusScan(
          fileObj,
          this.options.virusScan?.onInfected === 'quarantine' ? 'quarantine' : 'delete',
        );
      }

      if (shouldThumbnail && !this.imageProcessor?.isAvailable() && thumbnailKey) {
        void this.storageQueue.dispatchThumbnail(fileObj, thumbnailKey, options.thumbnailConfig);
      }
    }

    // ── 12. Metrics + Events ─────────────────────────────────────────────────
    const durationMs = Date.now() - start;
    this.metrics?.recordUpload(category, processedBuffer.byteLength, durationMs);

    this.logger?.info('Upload completed', {
      key,
      category,
      mimeType:      processedMime,
      size:          processedBuffer.byteLength,
      isPublic:      visibility === 'public',
      hasThumbnail:  !!thumbnailKey,
      durationMs,
      requestId:     options.requestId,
      correlationId: options.correlationId,
    });

    void this.publishEvent(STORAGE_EVENT_NAMES.FILE_UPLOADED, {
      key,
      bucket:       this.options.bucketName,
      category,
      mimeType:     processedMime,
      size:         processedBuffer.byteLength,
      isPublic:     visibility === 'public',
      thumbnailKey,
      width:        imageWidth,
      height:       imageHeight,
    }, options);

    return {
      ...fileObj,
      thumbnailKey,
      thumbnailUrl,
      width:       imageWidth,
      height:      imageHeight,
      isDuplicate: false,
    } as unknown as IFileObject;
  }

  async uploadStream(
    stream:  Readable,
    options: UploadOptions & { contentType: string; size?: number },
  ): Promise<IFileObject> {
    const chunks: Buffer[] = [];
    await new Promise<void>((resolve, reject) => {
      stream.on('data',  (c: Buffer) => chunks.push(c));
      stream.on('end',   resolve);
      stream.on('error', reject);
    });
    const buffer = Buffer.concat(chunks);
    return this.uploadBuffer(buffer, options, buffer.byteLength);
  }

  // ─── Delete ───────────────────────────────────────────────────────────────

  async delete(key: string, options: DeleteOptions = {}): Promise<void> {
    this.logger?.info('Deleting file', { key, requestId: options.requestId });

    await this.adapter.delete(key, options);

    // Delete the associated thumbnail alongside the original file.
    if (this.imageProcessor?.isAvailable()) {
      const thumbnailKey = this.imageProcessor.buildThumbnailKey(key);
      await this.adapter.delete(thumbnailKey, options).catch(() => {
        // Thumbnail may not exist — suppress the error.
      });
    }

    // CDN invalidation
    if (options.invalidateCdn !== false && this.cdn && this.options.publicBaseUrl) {
      const publicUrl = buildPublicUrl(this.options.publicBaseUrl, key);
      void this.cdn.purgeByUrl([publicUrl]).catch((err) => {
        this.logger?.warn('CDN purge failed after delete', { key, error: String(err) });
      });
    }

    // Evict caches
    if (this.cache) {
      await this.cache.set(`${STORAGE_CACHE_PREFIX_SIGNED_URL}${key}`, null, { ttlSeconds: 1 }).catch(() => {});
      await this.cache.set(`${STORAGE_CACHE_PREFIX_METADATA}${key}`,   null, { ttlSeconds: 1 }).catch(() => {});
    }

    this.metrics?.recordDelete();
    this.logger?.debug('File deleted', { key });
    void this.publishEvent(STORAGE_EVENT_NAMES.FILE_DELETED, { key, bucket: this.options.bucketName }, options);
  }

  // ─── Exists ───────────────────────────────────────────────────────────────

  async exists(key: string): Promise<boolean> {
    return this.adapter.exists(key);
  }

  // ─── Metadata ─────────────────────────────────────────────────────────────

  async getMetadata(key: string): Promise<ObjectMetadata> {
    const cacheKey = `${STORAGE_CACHE_PREFIX_METADATA}${key}`;
    if (this.cache) {
      const cached = await this.cache.get<ObjectMetadata>(cacheKey);
      if (cached) return cached;
    }
    const meta = await this.adapter.getMetadata(key);
    if (this.cache) {
      await this.cache.set(cacheKey, meta, { ttlSeconds: 300 }).catch(() => {});
    }
    return meta;
  }

  // ─── URLs ─────────────────────────────────────────────────────────────────

  getPublicUrl(key: string): string {
    if (!this.options.publicBaseUrl) {
      throw new Error('[StorageModule] publicBaseUrl is not configured.');
    }
    return buildPublicUrl(this.options.publicBaseUrl, key);
  }

  async getSignedDownloadUrl(
    key:     string,
    options: SignedDownloadUrlOptions = {},
  ): Promise<SignedDownloadUrlResult> {
    const ttl      = options.expiresInSeconds ?? this.defaultTtl;
    const cacheKey = `${STORAGE_CACHE_PREFIX_SIGNED_URL}${key}:${ttl}`;

    if (this.cache && this.options.signedUrlCacheTtlSeconds) {
      const cached = await this.cache.get<SignedDownloadUrlResult>(cacheKey);
      if (cached && new Date(cached.expiresAt) > new Date()) return cached;
    }

    const url       = await this.adapter.getSignedDownloadUrl(key, { expiresInSeconds: ttl });
    const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
    const result    = { url, key, expiresAt };

    if (this.cache && this.options.signedUrlCacheTtlSeconds) {
      await this.cache.set(cacheKey, result, { ttlSeconds: this.options.signedUrlCacheTtlSeconds }).catch(() => {});
    }

    this.metrics?.recordSignedUrl('download');
    return result;
  }

  async getSignedUploadUrl(options: SignedUploadUrlOptions): Promise<SignedUploadUrlResult> {
    const ttl       = options.expiresInSeconds ?? this.defaultTtl;
    const url       = await this.adapter.getSignedUploadUrl({ ...options, expiresInSeconds: ttl });
    const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
    this.metrics?.recordSignedUrl('upload');
    return { url, key: options.key, expiresAt };
  }

  // ─── Copy / Move ──────────────────────────────────────────────────────────

  async copy(sourceKey: string, destinationKey: string, options: CopyOptions = {}): Promise<void> {
    await this.adapter.copy(sourceKey, destinationKey, options);
    this.metrics?.recordCopy();
    this.logger?.info('File copied', { sourceKey, destinationKey });
    void this.publishEvent(STORAGE_EVENT_NAMES.FILE_COPIED, { sourceKey, destinationKey }, options);
  }

  async move(
    sourceKey:      string,
    destinationKey: string,
    options:        CopyOptions & DeleteOptions = {},
  ): Promise<void> {
    await this.copy(sourceKey, destinationKey, options);
    await this.delete(sourceKey, options);
    this.logger?.info('File moved', { sourceKey, destinationKey });
  }

  // ─── CDN (direct access) ──────────────────────────────────────────────────

  async invalidateCdnUrl(url: string): Promise<void> {
    if (!this.cdn) return;
    await this.cdn.purgeByUrl([url]);
    this.logger?.debug('CDN URL invalidated', { url });
  }

  async invalidateCdnPrefix(prefix: string): Promise<void> {
    if (!this.cdn) return;
    await this.cdn.purgeByPrefix(prefix);
    this.logger?.debug('CDN prefix invalidated', { prefix });
  }

  // ─── Health & Stats ───────────────────────────────────────────────────────

  async getHealthSnapshot(): Promise<StorageHealthSnapshot> {
    const adapterSnap = await this.adapter.getHealthSnapshot();
    return {
      ...adapterSnap,
      features: {
        dedup:           this.dedup?.isEnabled()            ?? false,
        virusScan:       this.virusScanner !== null && this.virusScanner.scannerName !== 'NoOp',
        imageProcessing: this.imageProcessor?.isAvailable() ?? false,
        queue:           this.storageQueue?.isConnected()   ?? false,
        cdn:             this.cdn !== null,
        multipart:       true,
      },
    };
  }

  async getStats(): Promise<StorageStats> {
    return this.adapter.getStats();
  }

  // ─── Key building ─────────────────────────────────────────────────────────

  buildKey(options: {
    category:   'image' | 'video' | 'pdf';
    mimeType:   string;
    namespace?: string;
    folder?:    string;
    fileName?:  string;
  }): string {
    return buildStorageKey({ ...options, keyPrefix: this.options.keyPrefix });
  }

  // ─── Private ──────────────────────────────────────────────────────────────

  private throwValidationError(
    v:           { errorCode?: string; reason?: string; detectedCategory?: string; normalizedMime?: string; extension?: string },
    contentType: string,
    fileSize:    number,
  ): never {
    switch (v.errorCode) {
      case 'EMPTY_FILE':
        throw new EmptyFileError();
      case 'UNSUPPORTED_MIME':
        throw new UnsupportedMimeTypeError(contentType, [
          ...DEFAULT_ALLOWED_MIME_TYPES.image,
          ...DEFAULT_ALLOWED_MIME_TYPES.video,
          ...DEFAULT_ALLOWED_MIME_TYPES.pdf,
        ]);
      case 'FILE_TOO_LARGE':
        throw new FileTooLargeError(
          fileSize,
          DEFAULT_MAX_FILE_SIZE_BYTES[v.detectedCategory as 'image' | 'video' | 'pdf'] ?? 0,
          v.detectedCategory ?? 'unknown',
        );
      case 'UNSAFE_EXTENSION':
        throw new UnsafeExtensionError(v.extension ?? 'unknown');
      case 'MIME_EXTENSION_MISMATCH':
        throw new MimeMismatchError(contentType, v.normalizedMime ?? 'unknown');
      default:
        throw new StorageUploadError('<pending>', v.reason);
    }
  }

  private async publishEvent(
    eventName: string,
    payload:   Record<string, unknown>,
    context:   { requestId?: string; correlationId?: string },
  ): Promise<void> {
    if (!this.events) return;
    try {
      await this.events.publish({
        eventId:        randomUUID(),
        eventName,
        occurredAt:     isoNow(),
        source:         'storage-module',
        version:        1,
        payload,
        requestId:      context.requestId,
        correlationId:  context.correlationId,
      });
    } catch (err) {
      this.logger?.warn('Storage event publish failed', { eventName, error: String(err) });
    }
  }
}
