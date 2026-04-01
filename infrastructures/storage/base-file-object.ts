
import { IFileObject, FileCategory, FileVisibility } from './storage.types';
import { isoNow } from './storage.utils';

// ─── Init shape ───────────────────────────────────────────────────────────────

export interface IFileObjectInit {
  key:        string;
  bucket:     string;
  url:        string;
  publicUrl?: string;
  mimeType:   string;
  size:       number;
  extension:  string;
  category:   FileCategory;
  isPublic:   boolean;
  hash?:      string;
  uploadedAt?: string;
  metadata?:  Record<string, string>;
}

// ─── Class ────────────────────────────────────────────────────────────────────

export class BaseFileObject implements IFileObject {
  readonly key:        string;
  readonly bucket:     string;
  readonly url:        string;
  readonly publicUrl?: string;
  readonly mimeType:   string;
  readonly size:       number;
  readonly extension:  string;
  readonly category:   FileCategory;
  readonly isPublic:   boolean;
  readonly hash?:      string;
  readonly uploadedAt: string;
  readonly metadata?:  Record<string, string>;

  constructor(init: IFileObjectInit) {
    this.key        = init.key;
    this.bucket     = init.bucket;
    this.url        = init.url;
    this.publicUrl  = init.publicUrl;
    this.mimeType   = init.mimeType;
    this.size       = init.size;
    this.extension  = init.extension;
    this.category   = init.category;
    this.isPublic   = init.isPublic;
    this.hash       = init.hash;
    this.uploadedAt = init.uploadedAt ?? isoNow();
    this.metadata   = init.metadata
      ? Object.freeze({ ...init.metadata })
      : undefined;

    Object.freeze(this);
  }

  toJSON(): IFileObject {
    return {
      key:        this.key,
      bucket:     this.bucket,
      url:        this.url,
      publicUrl:  this.publicUrl,
      mimeType:   this.mimeType,
      size:       this.size,
      extension:  this.extension,
      category:   this.category,
      isPublic:   this.isPublic,
      hash:       this.hash,
      uploadedAt: this.uploadedAt,
      metadata:   this.metadata,
    };
  }

  toString(): string {
    return `[FileObject key=${this.key} category=${this.category} size=${this.size}B isPublic=${this.isPublic}]`;
  }
}
