/**
 * deduplication/storage-dedup.service.ts
 *
 * StorageDedupService
 *
 * Hash-based file deduplication system.
 *
 * Problem solved:
 *   Without deduplication, uploading the same file twice wastes storage space,
 *   CDN bandwidth, and R2 storage costs. At scale (millions of users uploading
 *   profile pictures, documents, etc.) identical files accumulate rapidly.
 *
 * How it works:
 *   1. Before upload: compute SHA-256 hash of the raw buffer.
 *   2. Look up hash in the dedup registry (Redis via IStorageCacheService).
 *   3. If found: return the existing file object — zero bytes transferred.
 *   4. If not found: upload the file, then register the hash.
 *
 * Scope:
 *   Dedup operates within a scope string (defaults to bucket name).
 *   Scoping lets you control whether same-file across different namespaces
 *   (e.g. user1 vs user2 uploading the same avatar) should be deduplicated.
 *
 *   - Global scope (default): all uploads across all users
 *   - Namespace scope:        only deduplicate within the same namespace
 *   - No scope (disabled):    never deduplicate
 *
 * Cache key structure:
 *   storage:dedup:{scope}:{sha256hex}
 *
 * TTL:
 *   Records persist as long as the cache TTL allows.
 *   Use 0 (no TTL) for permanent dedup records — stored until explicitly evicted.
 *   Use a TTL for temporal dedup (e.g. 30 days) to avoid stale references.
 *
 * NOTE: This service is OPTIONAL. If STORAGE_DEDUP_ENABLED is false (default)
 * or STORAGE_CACHE_TOKEN is not wired, dedup is silently skipped.
 */

import { Injectable, Inject, Optional } from '@nestjs/common';
import { IStorageCacheService, IStorageLogger } from '../storage.interface';
import { IFileObject }          from '../storage.types';
import {
  STORAGE_CACHE_TOKEN,
  STORAGE_LOGGER_TOKEN,
  STORAGE_MODULE_OPTIONS,
} from '../storage.tokens';
import { StorageModuleOptions } from '../storage.types';
import { computeSha256, isoNow } from '../storage.utils';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface DedupRecord {
  /** SHA-256 hex of the original file bytes. */
  hash:       string;
  /** The storage key where the file lives. */
  key:        string;
  /** The bucket the file lives in. */
  bucket:     string;
  /** Full URL to the file. */
  url:        string;
  /** Public URL if applicable. */
  publicUrl?: string;
  /** MIME type of the stored file. */
  mimeType:   string;
  /** File size in bytes. */
  size:       number;
  /** ISO-8601 timestamp when this dedup record was created. */
  registeredAt: string;
}

export interface DedupCheckResult {
  isDuplicate:  boolean;
  existing?:    DedupRecord;
}

export interface DedupConfig {
  /** Whether deduplication is active. */
  enabled: boolean;
  /**
   * Scope for dedup lookups:
   *   'global'    — all files in the bucket share one dedup namespace
   *   'namespace' — only files in the same namespace are deduplicated
   *   'disabled'  — never deduplicate
   */
  scope: 'global' | 'namespace' | 'disabled';
  /**
   * TTL for dedup records in seconds.
   * 0 = no expiry (records persist as long as cache allows).
   */
  ttlSeconds: number;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const DEDUP_CACHE_PREFIX = 'storage:dedup:';

// ─── Service ──────────────────────────────────────────────────────────────────

@Injectable()
export class StorageDedupService {
  private readonly logger: IStorageLogger | null;
  private readonly config: DedupConfig;

  constructor(
    @Optional() @Inject(STORAGE_MODULE_OPTIONS)
    options: StorageModuleOptions = {} as StorageModuleOptions,

    @Optional() @Inject(STORAGE_CACHE_TOKEN)
    private readonly cache: IStorageCacheService | null = null,

    @Optional() @Inject(STORAGE_LOGGER_TOKEN)
    logger: IStorageLogger | null = null,
  ) {
    this.logger = logger ? logger.child('StorageDedupService') : null;
    this.config = {
      enabled:    options.dedup?.enabled    ?? false,
      scope:      options.dedup?.scope      ?? 'global',
      ttlSeconds: options.dedup?.ttlSeconds ?? 0,
    };
  }

  // ─── Public API ───────────────────────────────────────────────────────────

  /**
   * computeHash(buffer)
   *
   * Computes the SHA-256 hex digest of the file bytes.
   * Exposed so callers can pre-compute and reuse the hash.
   */
  computeHash(buffer: Buffer): string {
    return computeSha256(buffer);
  }

  /**
   * check(hash, namespace?)
   *
   * Looks up a hash in the dedup registry.
   * Returns { isDuplicate: true, existing: DedupRecord } if a match is found.
   * Returns { isDuplicate: false } otherwise.
   *
   * Always returns { isDuplicate: false } when:
   *   - dedup is disabled
   *   - cache is not wired
   *   - no record found for this hash
   */
  async check(hash: string, namespace?: string): Promise<DedupCheckResult> {
    if (!this.isActive()) return { isDuplicate: false };

    const cacheKey = this.buildCacheKey(hash, namespace);
    const record   = await this.cache!.get<DedupRecord>(cacheKey);

    if (!record) return { isDuplicate: false };

    this.logger?.debug('Duplicate file detected', {
      hash: hash.slice(0, 16) + '...',
      key:  record.key,
    });

    return { isDuplicate: true, existing: record };
  }

  /**
   * register(hash, fileObj, namespace?)
   *
   * Stores a hash → file mapping in the dedup registry.
   * Called after a successful upload.
   *
   * No-op when dedup is disabled or cache is not wired.
   */
  async register(
    hash:      string,
    fileObj:   IFileObject,
    namespace?: string,
  ): Promise<void> {
    if (!this.isActive()) return;

    const record: DedupRecord = {
      hash,
      key:          fileObj.key,
      bucket:       fileObj.bucket,
      url:          fileObj.url,
      publicUrl:    fileObj.publicUrl,
      mimeType:     fileObj.mimeType,
      size:         fileObj.size,
      registeredAt: isoNow(),
    };

    const cacheKey = this.buildCacheKey(hash, namespace);
    const ttl = this.config.ttlSeconds > 0
      ? { ttlSeconds: this.config.ttlSeconds }
      : undefined;

    await this.cache!.set(cacheKey, record, ttl);

    this.logger?.debug('Dedup record registered', {
      hash: hash.slice(0, 16) + '...',
      key:  fileObj.key,
    });
  }

  /**
   * invalidate(hash, namespace?)
   *
   * Removes a dedup record.
   * Call this when a file is deleted so future uploads of the same content
   * will be treated as new.
   */
  async invalidate(hash: string, namespace?: string): Promise<void> {
    if (!this.isActive()) return;

    const cacheKey = this.buildCacheKey(hash, namespace);
    // Evict by setting with 1s TTL (cache interface has no explicit delete)
    await this.cache!.set(cacheKey, null, { ttlSeconds: 1 });

    this.logger?.debug('Dedup record invalidated', {
      hash: hash.slice(0, 16) + '...',
    });
  }

  /**
   * isEnabled()
   *
   * Returns true when dedup is active and a cache backend is available.
   */
  isEnabled(): boolean {
    return this.isActive();
  }

  // ─── Private ──────────────────────────────────────────────────────────────

  private isActive(): boolean {
    return this.config.enabled && this.config.scope !== 'disabled' && this.cache !== null;
  }

  /**
   * buildCacheKey(hash, namespace?)
   *
   * Constructs the cache lookup key based on configured scope.
   *
   * Global:    storage:dedup:global:{hash}
   * Namespace: storage:dedup:ns:{namespace}:{hash}
   */
  private buildCacheKey(hash: string, namespace?: string): string {
    if (this.config.scope === 'namespace' && namespace) {
      return `${DEDUP_CACHE_PREFIX}ns:${namespace}:${hash}`;
    }
    return `${DEDUP_CACHE_PREFIX}global:${hash}`;
  }
}
