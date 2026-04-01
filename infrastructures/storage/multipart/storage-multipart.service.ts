
import { Injectable, Inject, Optional } from '@nestjs/common';
import { randomUUID }                   from 'crypto';
import {
  CreateMultipartUploadCommand,
  UploadPartCommand,
  CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import {
  MultipartSession,
  UploadedPart,
  InitiateMultipartOptions,
  InitiateMultipartResult,
  UploadPartResult,
  CompleteMultipartResult,
  MULTIPART_MIN_PART_SIZE,
  MULTIPART_MAX_PART_SIZE,
  MULTIPART_MAX_PARTS,
  MULTIPART_SESSION_PREFIX,
  MULTIPART_SESSION_TTL_SECONDS,
} from './storage-multipart.types';
import { BaseFileObject }            from '../base-file-object';
import { IStorageCacheService, IStorageLogger } from '../storage.interface';
import { StorageModuleOptions, UploadOptions }  from '../storage.types';
import {
  STORAGE_MODULE_OPTIONS,
  STORAGE_LOGGER_TOKEN,
  STORAGE_CACHE_TOKEN,
} from '../storage.tokens';
import {
  buildStorageKey, computeSha256,
  buildPublicUrl, categoryFromMime,
  normalizeMimeType, mimeToExtension, isoNow,
} from '../storage.utils';
import { DEFAULT_ALLOWED_MIME_TYPES }      from '../storage.constants';
import { resolveEndpoint }                 from '../storage.config';
import {
  StorageUploadError, StorageMaxRetriesError, KeyNotFoundError,
} from '../storage.errors';

// ─── Internal errors ──────────────────────────────────────────────────────────

export class MultipartSessionNotFoundError extends Error {
  constructor(sessionId: string) {
    super(`[StorageMultipart] Session not found: "${sessionId}". It may have expired or been aborted.`);
    this.name = 'MultipartSessionNotFoundError';
  }
}

export class MultipartPartSizeError extends Error {
  constructor(actualBytes: number, minBytes: number) {
    super(
      `[StorageMultipart] Part size ${actualBytes} bytes is below the minimum ${minBytes} bytes. ` +
      `All parts except the last must be ≥ ${(minBytes / 1024 / 1024).toFixed(0)} MB.`,
    );
    this.name = 'MultipartPartSizeError';
  }
}

export class MultipartMaxPartsError extends Error {
  constructor() {
    super(`[StorageMultipart] Maximum part count (${MULTIPART_MAX_PARTS}) reached.`);
    this.name = 'MultipartMaxPartsError';
  }
}

// ─── Service ──────────────────────────────────────────────────────────────────

@Injectable()
export class StorageMultipartService {
  private readonly s3Client:   S3Client;
  private readonly bucket:     string;
  private readonly logger:     IStorageLogger | null;
  private readonly sessionTtl: number;

  constructor(
    @Inject(STORAGE_MODULE_OPTIONS)
    private readonly options: StorageModuleOptions,

    @Optional() @Inject(STORAGE_CACHE_TOKEN)
    private readonly cache: IStorageCacheService | null = null,

    @Optional() @Inject(STORAGE_LOGGER_TOKEN)
    logger: IStorageLogger | null = null,
  ) {
    this.logger     = logger ? logger.child('StorageMultipartService') : null;
    this.bucket     = options.bucketName;
    this.sessionTtl = MULTIPART_SESSION_TTL_SECONDS;

    this.s3Client = new S3Client({
      region:   'auto',
      endpoint: resolveEndpoint(options),
      credentials: {
        accessKeyId:     options.accessKeyId,
        secretAccessKey: options.secretAccessKey,
      },
    });
  }

  // ─── Step 1: Initiate ─────────────────────────────────────────────────────

  async initiate(opts: InitiateMultipartOptions): Promise<InitiateMultipartResult> {
    const mime = normalizeMimeType(opts.contentType);
    const category = categoryFromMime(mime, {
      image: DEFAULT_ALLOWED_MIME_TYPES.image,
      video: DEFAULT_ALLOWED_MIME_TYPES.video,
      pdf:   DEFAULT_ALLOWED_MIME_TYPES.pdf,
    });

    if (!category) {
      throw new StorageUploadError('<pending>', `Unsupported MIME type for multipart: ${mime}`);
    }

    // Build final key
    const key = opts.key ?? buildStorageKey({
      category,
      mimeType:   mime,
      namespace:  opts.namespace,
      folder:     opts.folder,
      fileName:   opts.fileName,
      keyPrefix:  this.options.keyPrefix,
    });

    // Create R2 multipart upload — returns UploadId
    const cmd = new CreateMultipartUploadCommand({
      Bucket:      this.bucket,
      Key:         key,
      ContentType: mime,
      Metadata:    opts.metadata ? this.sanitizeMeta(opts.metadata) : undefined,
      CacheControl: 'public, max-age=31536000, immutable',
    });

    const response = await this.s3Client.send(cmd);

    if (!response.UploadId) {
      throw new StorageUploadError(key, 'R2 did not return UploadId');
    }

    const sessionId = randomUUID();
    const expiresAt = new Date(Date.now() + this.sessionTtl * 1000).toISOString();

    const session: MultipartSession = {
      sessionId,
      uploadId:    response.UploadId,
      key,
      bucket:      this.bucket,
      contentType: mime,
      category,
      totalBytes:  opts.totalBytes,
      parts:       [],
      createdAt:   isoNow(),
      expiresAt,
      uploadOptions: {
        namespace:     opts.namespace,
        folder:        opts.folder,
        visibility:    opts.visibility,
        metadata:      opts.metadata,
        requestId:     opts.requestId,
        correlationId: opts.correlationId,
      },
    };

    await this.saveSession(session);

    this.logger?.info('Multipart upload initiated', {
      sessionId,
      key,
      category,
      contentType: mime,
      requestId:   opts.requestId,
    });

    return {
      sessionId,
      key,
      minPartSize: MULTIPART_MIN_PART_SIZE,
      maxPartSize: MULTIPART_MAX_PART_SIZE,
      expiresAt,
    };
  }

  // ─── Step 2: Upload Part ──────────────────────────────────────────────────
  async uploadPart(
    sessionId:  string,
    partNumber: number,
    buffer:     Buffer,
    isLastPart: boolean = false,
  ): Promise<UploadPartResult> {
    const session = await this.loadSession(sessionId);

    // Validate part number
    if (partNumber < 1 || partNumber > MULTIPART_MAX_PARTS) {
      throw new RangeError(
        `Part number must be 1–${MULTIPART_MAX_PARTS}. Received: ${partNumber}`,
      );
    }

    if (session.parts.length >= MULTIPART_MAX_PARTS) {
      throw new MultipartMaxPartsError();
    }

    // Enforce minimum part size (except last part)
    if (!isLastPart && buffer.byteLength < MULTIPART_MIN_PART_SIZE) {
      throw new MultipartPartSizeError(buffer.byteLength, MULTIPART_MIN_PART_SIZE);
    }

    const cmd = new UploadPartCommand({
      Bucket:     this.bucket,
      Key:        session.key,
      UploadId:   session.uploadId,
      PartNumber: partNumber,
      Body:       buffer,
      ContentLength: buffer.byteLength,
    });

    const response = await this.s3Client.send(cmd);

    if (!response.ETag) {
      throw new StorageUploadError(session.key, `R2 returned no ETag for part ${partNumber}`);
    }

    // Record part
    const part: UploadedPart = {
      partNumber,
      etag: response.ETag,
      size: buffer.byteLength,
    };

    session.parts.push(part);
    await this.saveSession(session);

    // Progress calculation
    const bytesDone = session.parts.reduce((sum, p) => sum + p.size, 0);
    const progressPct = session.totalBytes
      ? Math.min(100, Math.round((bytesDone / session.totalBytes) * 100))
      : undefined;

    this.logger?.debug('Part uploaded', {
      sessionId,
      partNumber,
      size:        buffer.byteLength,
      partsTotal:  session.parts.length,
      progressPct,
    });

    return {
      partNumber,
      etag:          response.ETag,
      size:          buffer.byteLength,
      partsUploaded: session.parts.length,
      progressPct,
    };
  }

  // ─── Step 3: Complete ─────────────────────────────────────────────────────

  async complete(sessionId: string): Promise<CompleteMultipartResult> {
    const session = await this.loadSession(sessionId);

    if (session.parts.length === 0) {
      throw new StorageUploadError(session.key, 'Cannot complete: no parts uploaded.');
    }

    // Sort parts by partNumber — R2 requires them in order
    const sortedParts = [...session.parts].sort((a, b) => a.partNumber - b.partNumber);

    const cmd = new CompleteMultipartUploadCommand({
      Bucket:   this.bucket,
      Key:      session.key,
      UploadId: session.uploadId,
      MultipartUpload: {
        Parts: sortedParts.map((p) => ({
          PartNumber: p.partNumber,
          ETag:       p.etag,
        })),
      },
    });

    await this.s3Client.send(cmd);

    const totalBytes = sortedParts.reduce((sum, p) => sum + p.size, 0);

    const visibility = session.uploadOptions.visibility
      ?? this.options.defaultVisibility
      ?? 'private';

    const publicUrl = visibility === 'public' && this.options.publicBaseUrl
      ? buildPublicUrl(this.options.publicBaseUrl, session.key)
      : undefined;

    const url = publicUrl
      ?? `https://${this.options.accountId}.r2.cloudflarestorage.com/${this.bucket}/${session.key}`;

    const fileObj = new BaseFileObject({
      key:       session.key,
      bucket:    this.bucket,
      url,
      publicUrl,
      mimeType:  session.contentType,
      size:      totalBytes,
      extension: mimeToExtension(session.contentType),
      category:  session.category,
      isPublic:  visibility === 'public',
      metadata:  session.uploadOptions.metadata,
    });

    // Clear session
    await this.deleteSession(sessionId);

    this.logger?.info('Multipart upload completed', {
      sessionId,
      key:       session.key,
      partCount: sortedParts.length,
      totalBytes,
      requestId: session.uploadOptions.requestId,
    });

    return {
      file:       fileObj,
      partCount:  sortedParts.length,
      totalBytes,
    };
  }

  // ─── Step 4: Abort ────────────────────────────────────────────────────────

  async abort(sessionId: string): Promise<void> {
    let session: MultipartSession;
    try {
      session = await this.loadSession(sessionId);
    } catch {
      // Session already gone — nothing to abort
      return;
    }

    try {
      await this.s3Client.send(new AbortMultipartUploadCommand({
        Bucket:   this.bucket,
        Key:      session.key,
        UploadId: session.uploadId,
      }));
    } catch (err) {
      // Log but don't throw — still clean up local session
      this.logger?.warn('AbortMultipartUpload R2 call failed', {
        sessionId,
        key:    session.key,
        error:  String(err),
      });
    }

    await this.deleteSession(sessionId);

    this.logger?.info('Multipart upload aborted', { sessionId, key: session.key });
  }

  // ─── Diagnostics ──────────────────────────────────────────────────────────

  async getSession(sessionId: string): Promise<MultipartSession> {
    return this.loadSession(sessionId);
  }

  // ─── Private: session storage ─────────────────────────────────────────────

  private sessionKey(sessionId: string): string {
    return `${MULTIPART_SESSION_PREFIX}${sessionId}`;
  }

  private async saveSession(session: MultipartSession): Promise<void> {
    if (this.cache) {
      await this.cache.set(
        this.sessionKey(session.sessionId),
        session,
        { ttlSeconds: this.sessionTtl },
      );
    } else {
      this.inMemoryStore.set(session.sessionId, session);
    }
  }

  private async loadSession(sessionId: string): Promise<MultipartSession> {
    let session: MultipartSession | undefined;

    if (this.cache) {
      session = await this.cache.get<MultipartSession>(this.sessionKey(sessionId));
    } else {
      session = this.inMemoryStore.get(sessionId);
    }

    if (!session) throw new MultipartSessionNotFoundError(sessionId);
    return session;
  }

  private async deleteSession(sessionId: string): Promise<void> {
    if (this.cache) {
      await this.cache.set(this.sessionKey(sessionId), null, { ttlSeconds: 1 });
    } else {
      this.inMemoryStore.delete(sessionId);
    }
  }

  private readonly inMemoryStore = new Map<string, MultipartSession>();

  private sanitizeMeta(meta: Record<string, string>): Record<string, string> {
    const result: Record<string, string> = {};
    for (const [k, v] of Object.entries(meta)) {
      if (v !== null && v !== undefined) {
        result[k.toLowerCase().replace(/[^a-z0-9-]/g, '-')] = String(v).slice(0, 1024);
      }
    }
    return result;
  }
}
