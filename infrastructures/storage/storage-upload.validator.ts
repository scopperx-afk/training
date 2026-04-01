
import {
  DEFAULT_ALLOWED_MIME_TYPES,
  DEFAULT_MAX_FILE_SIZE_BYTES,
  MAGIC_SIGNATURES,
} from './storage.constants';
import {
  FileCategory,
  StorageModuleOptions,
  ValidationInput,
  ValidationResult,
} from './storage.types';
import {
  normalizeMimeType,
  extractExtension,
  isBlockedExtension,
  isSafeExtension,
  categoryFromMime,
  mimeToExtension,
} from './storage.utils';

export class StorageUploadValidator {
  private readonly allowedTypes: Record<FileCategory, readonly string[]>;
  private readonly maxSizes:     Record<FileCategory, number>;

  constructor(options?: Pick<StorageModuleOptions, 'allowedMimeTypes' | 'maxFileSizeBytes'>) {
    // Merge caller overrides with module defaults
    this.allowedTypes = {
      image: options?.allowedMimeTypes?.image ?? DEFAULT_ALLOWED_MIME_TYPES.image,
      video: options?.allowedMimeTypes?.video ?? DEFAULT_ALLOWED_MIME_TYPES.video,
      pdf:   options?.allowedMimeTypes?.pdf   ?? DEFAULT_ALLOWED_MIME_TYPES.pdf,
    };
    this.maxSizes = {
      image: options?.maxFileSizeBytes?.image ?? DEFAULT_MAX_FILE_SIZE_BYTES.image,
      video: options?.maxFileSizeBytes?.video ?? DEFAULT_MAX_FILE_SIZE_BYTES.video,
      pdf:   options?.maxFileSizeBytes?.pdf   ?? DEFAULT_MAX_FILE_SIZE_BYTES.pdf,
    };
  }

  // ─── Public API ───────────────────────────────────────────────────────────

  async validate(input: ValidationInput): Promise<ValidationResult> {
    // 1. Empty file check
    if (!input.buffer || input.buffer.length === 0) {
      return this.fail('EMPTY_FILE', 'File is empty or null.');
    }
    if (input.size === 0) {
      return this.fail('EMPTY_FILE', 'File size is zero.');
    }

    // 2. Extension safety check (on original filename if provided)
    if (input.originalName) {
      const ext = extractExtension(input.originalName);
      if (ext && isBlockedExtension(ext)) {
        return this.fail('UNSAFE_EXTENSION', `Extension ".${ext}" is not allowed.`);
      }
    }

    // 3. MIME type: normalize and look up category
    if (!input.mimeType) {
      return this.fail('UNSUPPORTED_MIME', 'No MIME type declared.');
    }
    const mime     = normalizeMimeType(input.mimeType);
    const category = categoryFromMime(mime, this.allowedTypes);

    if (!category) {
      const allAllowed = [
        ...this.allowedTypes.image,
        ...this.allowedTypes.video,
        ...this.allowedTypes.pdf,
      ];
      return this.fail(
        'UNSUPPORTED_MIME',
        `MIME type "${mime}" is not supported. Allowed: ${allAllowed.join(', ')}.`,
      );
    }

    // 4. Size check against per-category limit
    const limit = this.maxSizes[category];
    if (input.size > limit) {
      const actualMb = (input.size / 1024 / 1024).toFixed(1);
      const limitMb  = (limit     / 1024 / 1024).toFixed(1);
      return this.fail(
        'FILE_TOO_LARGE',
        `File (${actualMb} MB) exceeds the ${category} limit of ${limitMb} MB.`,
      );
    }

    // 5. Magic bytes check — verify declared MIME matches actual file content
    const magicResult = this.checkMagicBytes(input.buffer, mime);
    if (!magicResult.matches) {
      if (magicResult.detected) {
        return this.fail(
          'MIME_EXTENSION_MISMATCH',
          `Declared MIME "${mime}" does not match detected signature "${magicResult.detected}". ` +
          `Possible file spoofing.`,
        );
      }
    }

    // 6. Extension consistency (if originalName provided)
    let extension = mimeToExtension(mime);
    if (input.originalName) {
      const nameExt = extractExtension(input.originalName);
      if (nameExt && !isSafeExtension(nameExt)) {
        return this.fail('UNSAFE_EXTENSION', `Extension ".${nameExt}" is not allowed.`);
      }
      // Use extension from original name if it's consistent with MIME
      if (nameExt && isSafeExtension(nameExt)) {
        extension = nameExt;
      }
    }

    return {
      isValid:           true,
      detectedCategory:  category,
      normalizedMime:    mime,
      extension,
    };
  }

  // ─── Private Helpers ──────────────────────────────────────────────────────

  private checkMagicBytes(
    buffer:       Buffer,
    declaredMime: string,
  ): { matches: boolean; detected?: string } {
    for (const sig of MAGIC_SIGNATURES) {
      if (!this.bufferMatchesSignature(buffer, sig.bytes, sig.offset)) continue;

      // A signature matched — check if it belongs to the declared MIME
      if (sig.mime === declaredMime) {
        return { matches: true };
      }

      const ftyp4 = new Set(['video/mp4', 'video/quicktime', 'video/x-matroska', 'image/heic', 'image/avif']);
      if (ftyp4.has(sig.mime) && ftyp4.has(declaredMime)) {
        return { matches: true };
      }

      // WebM and MKV share the same EBML header
      if (
        (sig.mime === 'video/webm' && declaredMime === 'video/x-matroska') ||
        (sig.mime === 'video/x-matroska' && declaredMime === 'video/webm')
      ) {
        return { matches: true };
      }

      return { matches: false, detected: sig.mime };
    }

    return { matches: true };
  }

  private bufferMatchesSignature(buffer: Buffer, bytes: number[], offset: number): boolean {
    if (buffer.length < offset + bytes.length) return false;
    for (let i = 0; i < bytes.length; i++) {
      if (bytes[i] === -1) continue; // wildcard
      if (buffer[offset + i] !== bytes[i]) return false;
    }
    return true;
  }

  private fail(
    errorCode: ValidationResult['errorCode'],
    reason:    string,
  ): ValidationResult {
    return { isValid: false, reason, errorCode };
  }
}
