
import { Injectable, Inject, Optional } from '@nestjs/common';
import { IStorageLogger }               from '../storage.interface';
import { IFileObject }                  from '../storage.types';
import {
  STORAGE_LOGGER_TOKEN,
  STORAGE_MODULE_OPTIONS,
} from '../storage.tokens';
import { StorageModuleOptions }         from '../storage.types';
import {
  STORAGE_QUEUE_NAME,
  STORAGE_JOB_NAMES,
  ImageOptimizeJobPayload,
  ThumbnailJobPayload,
  VirusScanJobPayload,
  CdnInvalidateJobPayload,
  StorageCleanupJobPayload,
} from './storage-queue.jobs';

export const STORAGE_QUEUE_TOKEN = 'STORAGE_QUEUE_TOKEN';

// ─── Minimal QueueService interface ──────────────────────────────────────────
interface IQueueService {
  add(job: {
    queueName:   string;
    jobName:     string;
    payload:     unknown;
    options?:    {
      maxAttempts?:  number;
      delayMs?:      number;
      priority?:     number;
      correlationId?: string;
      requestId?:    string;
    };
  }): Promise<void>;
}

// ─── Service ──────────────────────────────────────────────────────────────────

@Injectable()
export class StorageQueueService {
  private readonly logger: IStorageLogger | null;

  constructor(
    @Optional() @Inject(STORAGE_MODULE_OPTIONS)
    private readonly options: StorageModuleOptions = {} as StorageModuleOptions,

    @Optional() @Inject(STORAGE_QUEUE_TOKEN)
    private readonly queue: IQueueService | null = null,

    @Optional() @Inject(STORAGE_LOGGER_TOKEN)
    logger: IStorageLogger | null = null,
  ) {
    this.logger = logger ? logger.child('StorageQueueService') : null;
  }

  // ─── Job Dispatchers ──────────────────────────────────────────────────────

  async dispatchImageOptimize(
    fileObj:          IFileObject,
    preset            = 'optimize',
    replaceOriginal   = false,
  ): Promise<void> {
    if (!this.queue) return;

    const payload: ImageOptimizeJobPayload = {
      key:            fileObj.key,
      bucket:         fileObj.bucket,
      mimeType:       fileObj.mimeType,
      preset,
      replaceOriginal,
      requestId:      fileObj.metadata?.['requestId'],
      correlationId:  fileObj.metadata?.['correlationId'],
    };

    await this.enqueue(STORAGE_JOB_NAMES.IMAGE_OPTIMIZE, payload, {
      maxAttempts: 3,
      correlationId: payload.correlationId,
    });

    this.logger?.debug('Image optimize job dispatched', { key: fileObj.key, preset });
  }

  async dispatchThumbnail(
    fileObj:      IFileObject,
    thumbnailKey: string,
    config:       { width?: number; height?: number; format?: string; quality?: number } = {},
  ): Promise<void> {
    if (!this.queue) return;

    const payload: ThumbnailJobPayload = {
      key:           fileObj.key,
      bucket:        fileObj.bucket,
      mimeType:      fileObj.mimeType,
      thumbnailKey,
      width:         config.width  ?? 400,
      height:        config.height ?? 400,
      format:        config.format ?? 'jpeg',
      quality:       config.quality ?? 80,
      requestId:     fileObj.metadata?.['requestId'],
      correlationId: fileObj.metadata?.['correlationId'],
    };

    await this.enqueue(STORAGE_JOB_NAMES.THUMBNAIL, payload, {
      maxAttempts: 3,
      correlationId: payload.correlationId,
    });

    this.logger?.debug('Thumbnail job dispatched', {
      key:          fileObj.key,
      thumbnailKey,
    });
  }

  async dispatchVirusScan(
    fileObj:    IFileObject,
    onInfected: VirusScanJobPayload['onInfected'] = 'delete',
  ): Promise<void> {
    if (!this.queue) return;

    const payload: VirusScanJobPayload = {
      key:           fileObj.key,
      bucket:        fileObj.bucket,
      mimeType:      fileObj.mimeType,
      size:          fileObj.size,
      hash:          fileObj.hash,
      onInfected,
      requestId:     fileObj.metadata?.['requestId'],
      correlationId: fileObj.metadata?.['correlationId'],
    };

    await this.enqueue(STORAGE_JOB_NAMES.VIRUS_SCAN, payload, {
      maxAttempts: 2,
      correlationId: payload.correlationId,
    });

    this.logger?.debug('Virus scan job dispatched', { key: fileObj.key });
  }

  async dispatchCdnInvalidate(
    urls:           string[],
    reason:         CdnInvalidateJobPayload['reason'] = 'delete',
    context:        { requestId?: string; correlationId?: string } = {},
  ): Promise<void> {
    if (!this.queue || urls.length === 0) return;

    const payload: CdnInvalidateJobPayload = {
      urls,
      reason,
      requestId:     context.requestId,
      correlationId: context.correlationId,
    };

    // CDN invalidation should be high priority and fast
    await this.enqueue(STORAGE_JOB_NAMES.CDN_INVALIDATE, payload, {
      maxAttempts:  3,
      priority:     2, // HIGH
      correlationId: payload.correlationId,
    });

    this.logger?.debug('CDN invalidate job dispatched', { urlCount: urls.length, reason });
  }

  async dispatchCleanup(
    mode:          StorageCleanupJobPayload['mode'],
    olderThanDays?: number,
  ): Promise<void> {
    if (!this.queue) return;

    const payload: StorageCleanupJobPayload = { mode, olderThanDays };

    await this.enqueue(STORAGE_JOB_NAMES.CLEANUP, payload, {
      maxAttempts: 1,
      priority:    5, // LOW — cleanup is not time-critical
    });

    this.logger?.debug('Cleanup job dispatched', { mode, olderThanDays });
  }

  /**
   * isConnected()
   * Returns true when a queue backend is wired.
   */
  isConnected(): boolean {
    return this.queue !== null;
  }

  // ─── Private ──────────────────────────────────────────────────────────────

  private async enqueue(
    jobName:  string,
    payload:  unknown,
    opts:     { maxAttempts?: number; priority?: number; delayMs?: number; correlationId?: string } = {},
  ): Promise<void> {
    if (!this.queue) return;

    try {
      await this.queue.add({
        queueName: STORAGE_QUEUE_NAME,
        jobName,
        payload,
        options: {
          maxAttempts:   opts.maxAttempts ?? 3,
          priority:      opts.priority    ?? 3,
          delayMs:       opts.delayMs     ?? 0,
          correlationId: opts.correlationId,
        },
      });
    } catch (err) {
      // Queue failures must NEVER crash storage operations
      this.logger?.warn('Failed to enqueue storage job', {
        jobName,
        error: String(err),
      });
    }
  }
}
