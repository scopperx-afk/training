
export type ImageFormat = 'jpeg' | 'jpg' | 'png' | 'webp' | 'avif' | 'gif';

export interface ResizeOperation {
  type:    'resize';
  width?:  number;
  height?: number;
  fit?:    'cover' | 'contain' | 'fill' | 'inside' | 'outside';
  position?: 'center' | 'top' | 'bottom' | 'left' | 'right';
  withoutEnlargement?: boolean;
}

export interface CompressOperation {
  type:     'compress';
  quality?: number;   // 1–100, default: 85
}

export interface ConvertOperation {
  type:    'convert';
  format:  ImageFormat;
  quality?: number;
}

export interface StripExifOperation {
  type: 'stripExif';
}

export interface GrayscaleOperation {
  type: 'grayscale';
}

export interface RotateOperation {
  type:   'rotate';
  angle:  number;   // 90, 180, 270
}

export type ImageOperation =
  | ResizeOperation
  | CompressOperation
  | ConvertOperation
  | StripExifOperation
  | GrayscaleOperation
  | RotateOperation;

export interface ImageProcessingPipeline {
  name:       string;
  operations: ImageOperation[];
}

// ─── Processing Result ────────────────────────────────────────────────────────

export interface ImageProcessingResult {
  /** Processed image bytes. */
  buffer:    Buffer;
  /** Final MIME type after all operations. */
  mimeType:  string;
  /** File extension without dot. */
  extension: string;
  /** Image width after processing (px). */
  width?:    number;
  /** Image height after processing (px). */
  height?:   number;
  /** File size in bytes. */
  size:      number;
  /** Original format before conversion. */
  originalFormat?: string;
}

// ─── Thumbnail config ─────────────────────────────────────────────────────────

export interface ThumbnailConfig {
  width:   number;
  height:  number;
  fit?:    'cover' | 'contain' | 'inside';
  format?: ImageFormat;
  quality?: number;
  /** Suffix appended to the key before extension: key_thumb.jpg */
  suffix?: string;
}

// ─── Built-in presets ─────────────────────────────────────────────────────────

export const IMAGE_PRESETS: Record<string, ImageProcessingPipeline> = {
  /** Strip EXIF + compress JPEG/PNG at quality 85. */
  optimize: {
    name: 'optimize',
    operations: [
      { type: 'stripExif' },
      { type: 'compress', quality: 85 },
    ],
  },

  /** Convert to WebP at quality 85 — best compression for web delivery. */
  webp: {
    name: 'webp',
    operations: [
      { type: 'stripExif' },
      { type: 'convert', format: 'webp', quality: 85 },
    ],
  },


  maxResizeAndOptimize: {
    name: 'maxResizeAndOptimize',
    operations: [
      { type: 'resize', width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true },
      { type: 'stripExif' },
      { type: 'compress', quality: 85 },
    ],
  },

  /** Square thumbnail (400×400 cover crop). */
  thumbnail: {
    name: 'thumbnail',
    operations: [
      { type: 'resize', width: 400, height: 400, fit: 'cover', position: 'center' },
      { type: 'convert', format: 'jpeg', quality: 80 },
    ],
  },

  /** Small avatar (150×150 cover crop). */
  avatar: {
    name: 'avatar',
    operations: [
      { type: 'resize', width: 150, height: 150, fit: 'cover', position: 'center' },
      { type: 'convert', format: 'jpeg', quality: 85 },
    ],
  },
};

/** Default thumbnail config used when no ThumbnailConfig is provided. */
export const DEFAULT_THUMBNAIL_CONFIG: ThumbnailConfig = {
  width:   400,
  height:  400,
  fit:     'cover',
  format:  'jpeg',
  quality: 80,
  suffix:  'thumb',
};
