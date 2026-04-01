import { Injectable, Inject, Optional } from '@nestjs/common';
import { IStorageLogger }               from '../storage.interface';
import { STORAGE_LOGGER_TOKEN }         from '../storage.tokens';
import {
  ImageOperation,
  ImageProcessingPipeline,
  ImageProcessingResult,
  ThumbnailConfig,
  DEFAULT_THUMBNAIL_CONFIG,
  IMAGE_PRESETS,
} from './storage-image-processor.types';

// ─── Sharp type stub ──────────────────────────────────────────────────────────
// Defined locally to avoid hard compile-time dependency on @types/sharp.

type SharpInstance = {
  metadata(): Promise<{ width?: number; height?: number; format?: string }>;
  resize(width?: number, height?: number, opts?: Record<string, unknown>): SharpInstance;
  jpeg(opts?: { quality?: number; progressive?: boolean }): SharpInstance;
  png(opts?: { compressionLevel?: number }): SharpInstance;
  webp(opts?: { quality?: number }): SharpInstance;
  avif(opts?: { quality?: number }): SharpInstance;
  grayscale(): SharpInstance;
  rotate(angle: number): SharpInstance;
  withMetadata(opts?: { orientation?: number }): SharpInstance;
  toBuffer(): Promise<Buffer>;
};

type SharpConstructor = (input: Buffer) => SharpInstance;

// ─── Service ──────────────────────────────────────────────────────────────────

@Injectable()
export class StorageImageProcessorService {
  private readonly logger: IStorageLogger | null;
  private sharp: SharpConstructor | null = null;

  constructor(
    @Optional() @Inject(STORAGE_LOGGER_TOKEN)
    logger: IStorageLogger | null = null,
  ) {
    this.logger = logger ? logger.child('StorageImageProcessorService') : null;
    this.loadSharp();
  }

  // ─── Public API ───────────────────────────────────────────────────────────

  /**
   * process(buffer, pipeline)
   *
   * Applies a sequence of image operations to the buffer in order.
   * Returns the processed buffer + dimensions + final MIME type.
   *
   * If sharp is not installed, returns original buffer unchanged.
   */
  async process(
    buffer:   Buffer,
    pipeline: ImageProcessingPipeline,
  ): Promise<ImageProcessingResult> {
    if (!this.sharp) {
      this.logger?.warn('Sharp not available — skipping image processing', {
        pipeline: pipeline.name,
      });
      return this.passthroughResult(buffer);
    }

    try {
      let instance = this.sharp(buffer);
      const originalMeta = await instance.metadata();
      let currentMime = this.formatToMime(originalMeta.format ?? 'jpeg');
      let currentExt  = originalMeta.format ?? 'jpg';

      for (const op of pipeline.operations) {
        instance = this.applyOperation(instance, op);

        if (op.type === 'convert') {
          currentMime = this.formatToMime(op.format);
          currentExt  = op.format === 'jpg' ? 'jpg' : op.format;
        }
      }

      const processedBuffer = await instance.toBuffer();
      const finalMeta       = await this.sharp(processedBuffer).metadata();

      this.logger?.debug('Image processing completed', {
        pipeline: pipeline.name,
        originalSize: buffer.byteLength,
        finalSize:    processedBuffer.byteLength,
        reduction:    `${((1 - processedBuffer.byteLength / buffer.byteLength) * 100).toFixed(1)}%`,
        width:        finalMeta.width,
        height:       finalMeta.height,
      });

      return {
        buffer:         processedBuffer,
        mimeType:       currentMime,
        extension:      currentExt,
        width:          finalMeta.width,
        height:         finalMeta.height,
        size:           processedBuffer.byteLength,
        originalFormat: originalMeta.format,
      };
    } catch (err) {
      this.logger?.error('Image processing failed — returning original', err, {
        pipeline: pipeline.name,
      });
      return this.passthroughResult(buffer);
    }
  }

  /**
   * processPreset(buffer, presetName)
   *
   * Convenience wrapper using a built-in preset name.
   * Available presets: 'optimize', 'webp', 'maxResizeAndOptimize', 'thumbnail', 'avatar'
   */
  async processPreset(
    buffer:     Buffer,
    presetName: keyof typeof IMAGE_PRESETS,
  ): Promise<ImageProcessingResult> {
    const pipeline = IMAGE_PRESETS[presetName];
    if (!pipeline) {
      throw new Error(`[ImageProcessor] Unknown preset: "${presetName}". Available: ${Object.keys(IMAGE_PRESETS).join(', ')}`);
    }
    return this.process(buffer, pipeline);
  }

  /**
   * generateThumbnail(buffer, config?)
   *
   * Generates a thumbnail from the image buffer.
   * Returns the thumbnail buffer + derived key suffix.
   */
  async generateThumbnail(
    buffer: Buffer,
    config: ThumbnailConfig = DEFAULT_THUMBNAIL_CONFIG,
  ): Promise<ImageProcessingResult> {
    const pipeline: ImageProcessingPipeline = {
      name: 'thumbnail',
      operations: [
        {
          type:     'resize',
          width:    config.width,
          height:   config.height,
          fit:      config.fit ?? 'cover',
          position: 'center',
          withoutEnlargement: false,
        },
        {
          type:    'convert',
          format:  config.format ?? 'jpeg',
          quality: config.quality ?? 80,
        },
      ],
    };

    return this.process(buffer, pipeline);
  }

  /**
   * buildThumbnailKey(originalKey, config?)
   *
   * Derives the thumbnail storage key from the original file key.
   * Example: 'images/2026/03/abc.jpg' → 'images/2026/03/abc_thumb.jpg'
   */
  buildThumbnailKey(originalKey: string, config: ThumbnailConfig = DEFAULT_THUMBNAIL_CONFIG): string {
    const suffix = config.suffix ?? 'thumb';
    const format = config.format ?? 'jpeg';
    const ext    = format === 'jpeg' ? 'jpg' : format;

    // Remove existing extension and append suffix + new extension
    const withoutExt = originalKey.replace(/\.[^.]+$/, '');
    return `${withoutExt}_${suffix}.${ext}`;
  }

  /**
   * getMetadata(buffer)
   *
   * Reads image dimensions and format without processing.
   */
  async getMetadata(buffer: Buffer): Promise<{
    width?:  number;
    height?: number;
    format?: string;
    size:    number;
  }> {
    if (!this.sharp) return { size: buffer.byteLength };
    try {
      const meta = await this.sharp(buffer).metadata();
      return { width: meta.width, height: meta.height, format: meta.format, size: buffer.byteLength };
    } catch {
      return { size: buffer.byteLength };
    }
  }

  /**
   * isAvailable()
   * Returns true when Sharp is installed and usable.
   */
  isAvailable(): boolean {
    return this.sharp !== null;
  }

  // ─── Private ──────────────────────────────────────────────────────────────

  private applyOperation(instance: SharpInstance, op: ImageOperation): SharpInstance {
    switch (op.type) {
      case 'resize':
        return instance.resize(op.width, op.height, {
          fit:                op.fit ?? 'inside',
          position:           op.position ?? 'center',
          withoutEnlargement: op.withoutEnlargement ?? true,
        });

      case 'compress':
        // Apply quality to the current format by re-encoding
        return instance
          .jpeg({ quality: op.quality ?? 85, progressive: true });

      case 'convert':
        switch (op.format) {
          case 'webp':  return instance.webp({ quality: op.quality ?? 85 });
          case 'avif':  return instance.avif({ quality: op.quality ?? 80 });
          case 'png':   return instance.png({ compressionLevel: 8 });
          case 'jpeg':
          case 'jpg':   return instance.jpeg({ quality: op.quality ?? 85, progressive: true });
          default:      return instance;
        }

      case 'stripExif':
        // withMetadata() with no args strips all EXIF but preserves orientation
        return (instance as unknown as { withMetadata(opts?: object): SharpInstance }).withMetadata({ orientation: undefined as unknown as number });

      case 'grayscale':
        return instance.grayscale();

      case 'rotate':
        return instance.rotate(op.angle);

      default:
        return instance;
    }
  }

  private formatToMime(format: string): string {
    const map: Record<string, string> = {
      jpeg: 'image/jpeg',
      jpg:  'image/jpeg',
      png:  'image/png',
      webp: 'image/webp',
      avif: 'image/avif',
      gif:  'image/gif',
      heic: 'image/heic',
      heif: 'image/heif',
    };
    return map[format] ?? 'image/jpeg';
  }

  private passthroughResult(buffer: Buffer): ImageProcessingResult {
    return {
      buffer,
      mimeType:  'image/jpeg',
      extension: 'jpg',
      size:      buffer.byteLength,
    };
  }

  private loadSharp(): void {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      this.sharp = require('sharp') as SharpConstructor;
      this.logger?.debug('Sharp image processing library loaded');
    } catch {
      this.logger?.warn(
        'Sharp not installed. Image processing pipeline disabled. ' +
        'Run: npm install sharp',
      );
      this.sharp = null;
    }
  }
}
