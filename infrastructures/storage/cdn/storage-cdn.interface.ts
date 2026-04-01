/**
 * cdn/storage-cdn.interface.ts
 *
 * Abstract contract for CDN cache invalidation.
 *
 * Why CDN invalidation?
 *   When a file is deleted or replaced, CDN edge nodes may still serve the
 *   old cached version for the remainder of its TTL (hours or days).
 *   Programmatic cache purge ensures immediate propagation of changes.
 *
 * Supported operations:
 *   - purgeByUrl(urls)      — invalidate specific file URLs
 *   - purgeByPrefix(prefix) — invalidate all files under a path prefix
 *   - purgeAll()            — purge entire zone cache (use sparingly)
 */

export interface ICdnAdapter {
  /**
   * Purge specific URLs from CDN edge caches.
   * At most 30 URLs per call (Cloudflare limit).
   */
  purgeByUrl(urls: string[]): Promise<CdnPurgeResult>;

  /**
   * Purge all URLs matching a prefix.
   * E.g. prefix = 'https://cdn.example.com/images/2026/03/users/'
   * Purges all files uploaded in March 2026 for users.
   */
  purgeByPrefix(prefix: string): Promise<CdnPurgeResult>;

  /**
   * Purge the entire CDN zone cache.
   * Use ONLY for emergency cache clearing — very expensive operation.
   */
  purgeAll(): Promise<CdnPurgeResult>;

  /**
   * Check CDN adapter connectivity.
   */
  ping(): Promise<boolean>;
}

export interface CdnPurgeResult {
  success:   boolean;
  purgedUrls?: string[];
  error?:    string;
}
