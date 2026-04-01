import { Injectable, Inject, Optional } from '@nestjs/common';
import { STORAGE_MODULE_OPTIONS, STORAGE_METRICS_TOKEN } from './storage.tokens';
import { IStorageMetricsRecorder } from './storage.interface';
import { StorageModuleOptions, StorageStats, FileCategory } from './storage.types';
import { STORAGE_METRIC_NAMES } from './storage.constants';
import { isoNow } from './storage.utils';

@Injectable()
export class StorageMetricsService {
  private readonly recorder: IStorageMetricsRecorder | null;

  // ─── In-process counters ─────────────────────────────────────────────────
  private uploads          = 0;
  private deletes          = 0;
  private signedUrls       = 0;
  private existsChecks     = 0;
  private copies           = 0;
  private errors           = 0;
  private retries          = 0;
  private validationFails  = 0;
  private bytesUploaded    = 0;
  private readonly startedAt = isoNow();

  constructor(
    @Optional() @Inject(STORAGE_MODULE_OPTIONS) _options: StorageModuleOptions = {} as StorageModuleOptions,
    @Optional() @Inject(STORAGE_METRICS_TOKEN) recorder: IStorageMetricsRecorder | null = null,
  ) {
    this.recorder = recorder;
  }

  // ─── Counters ─────────────────────────────────────────────────────────────

  recordUpload(category: FileCategory, bytes: number, durationMs: number): void {
    this.uploads++;
    this.bytesUploaded += bytes;
    this.emit('increment', STORAGE_METRIC_NAMES.UPLOAD_TOTAL,    1,       { category });
    this.emit('increment', STORAGE_METRIC_NAMES.UPLOAD_BYTES,    bytes,   { category });
    this.emit('timing',    STORAGE_METRIC_NAMES.UPLOAD_DURATION, durationMs, { category });
  }

  recordDelete(category?: FileCategory): void {
    this.deletes++;
    this.emit('increment', STORAGE_METRIC_NAMES.DELETE_TOTAL, 1, category ? { category } : {});
  }

  recordSignedUrl(type: 'download' | 'upload'): void {
    this.signedUrls++;
    this.emit('increment', STORAGE_METRIC_NAMES.SIGNED_URL_TOTAL, 1, { type });
  }

  recordExists(): void {
    this.existsChecks++;
    this.emit('increment', STORAGE_METRIC_NAMES.EXISTS_TOTAL, 1, {});
  }

  recordCopy(): void {
    this.copies++;
    this.emit('increment', STORAGE_METRIC_NAMES.COPY_TOTAL, 1, {});
  }

  recordError(operation: string): void {
    this.errors++;
    this.emit('increment', STORAGE_METRIC_NAMES.ERROR_TOTAL, 1, { operation });
  }

  recordRetry(operation: string): void {
    this.retries++;
    this.emit('increment', STORAGE_METRIC_NAMES.RETRY_TOTAL, 1, { operation });
  }

  recordValidationFailure(reason: string): void {
    this.validationFails++;
    this.emit('increment', STORAGE_METRIC_NAMES.VALIDATION_FAIL, 1, { reason });
  }

  // ─── Snapshot ─────────────────────────────────────────────────────────────

  snapshot(): StorageStats {
    return {
      uploads:          this.uploads,
      deletes:          this.deletes,
      signedUrlsIssued: this.signedUrls,
      errors:           this.errors,
      bytesUploaded:    this.bytesUploaded,
      capturedAt:       isoNow(),
    };
  }

  // ─── Private ──────────────────────────────────────────────────────────────

  private emit(
    method:  'increment' | 'timing' | 'gauge',
    metric:  string,
    value:   number,
    labels:  Record<string, string>,
  ): void {
    if (!this.recorder) return;
    try {
      this.recorder[method](metric, value, labels);
    } catch {
      // Metric recording must NEVER affect storage operations
    }
  }
}
