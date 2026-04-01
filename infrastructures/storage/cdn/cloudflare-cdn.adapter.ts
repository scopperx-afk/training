/**
 * cdn/cloudflare-cdn.adapter.ts
 *
 * CloudflareCdnAdapter
 *
 * CDN cache invalidation via Cloudflare Cache Purge API.
 * Requires: Cloudflare API Token with Cache Purge permission.
 *
 * Docs: https://developers.cloudflare.com/api/operations/zone-purge
 *
 * Key behaviors:
 *   - purgeByUrl(): POST /zones/{zoneId}/purge_cache { files: [...] }
 *   - purgeByPrefix(): POST /zones/{zoneId}/purge_cache { prefixes: [...] }
 *   - purgeAll(): POST /zones/{zoneId}/purge_cache { purge_everything: true }
 *   - Batching: Cloudflare allows max 30 URLs per purge call — we batch automatically.
 *   - Retries: transient API failures are retried with exponential backoff.
 *
 * Tokens vs API Keys:
 *   Use Cloudflare API Tokens (not Global API Keys) with scoped permissions.
 *   Required permission: Zone.Cache Purge (Edit)
 */

import { Injectable, Inject, Optional } from '@nestjs/common';
import { ICdnAdapter, CdnPurgeResult }  from './storage-cdn.interface';
import { IStorageLogger }               from '../storage.interface';
import { STORAGE_LOGGER_TOKEN }         from '../storage.tokens';
import { exponentialDelay }             from '../storage.utils';

// ─── Config ───────────────────────────────────────────────────────────────────

export interface CloudflareCdnConfig {
  /** Cloudflare API Token with Cache Purge permission. */
  apiToken:  string;
  /** Cloudflare Zone ID. Found in the zone Overview page. */
  zoneId:    string;
  /** Maximum retries on API failure. Default: 3. */
  maxRetries?: number;
}

export const CLOUDFLARE_CDN_CONFIG = 'CLOUDFLARE_CDN_CONFIG';

// ─── Constants ────────────────────────────────────────────────────────────────

const CLOUDFLARE_API_BASE  = 'https://api.cloudflare.com/client/v4';
const MAX_URLS_PER_CALL    = 30;   // Cloudflare API limit
const DEFAULT_MAX_RETRIES  = 3;

// ─── Adapter ──────────────────────────────────────────────────────────────────

@Injectable()
export class CloudflareCdnAdapter implements ICdnAdapter {
  private readonly logger: IStorageLogger | null;
  private readonly maxRetries: number;

  constructor(
    @Inject(CLOUDFLARE_CDN_CONFIG)
    private readonly config: CloudflareCdnConfig,

    @Optional() @Inject(STORAGE_LOGGER_TOKEN)
    logger: IStorageLogger | null = null,
  ) {
    this.logger     = logger ? logger.child('CloudflareCdnAdapter') : null;
    this.maxRetries = config.maxRetries ?? DEFAULT_MAX_RETRIES;
  }

  // ─── ICdnAdapter ──────────────────────────────────────────────────────────

  async purgeByUrl(urls: string[]): Promise<CdnPurgeResult> {
    if (urls.length === 0) return { success: true, purgedUrls: [] };

    this.logger?.info('CDN purge by URL', { count: urls.length });

    // Batch into groups of MAX_URLS_PER_CALL
    const batches: string[][] = [];
    for (let i = 0; i < urls.length; i += MAX_URLS_PER_CALL) {
      batches.push(urls.slice(i, i + MAX_URLS_PER_CALL));
    }

    const results: string[] = [];
    for (const batch of batches) {
      const result = await this.callPurgeApi({ files: batch });
      if (!result.success) return result;
      results.push(...batch);
    }

    this.logger?.debug('CDN purge by URL completed', { purgedCount: results.length });
    return { success: true, purgedUrls: results };
  }

  async purgeByPrefix(prefix: string): Promise<CdnPurgeResult> {
    this.logger?.info('CDN purge by prefix', { prefix });
    const result = await this.callPurgeApi({ prefixes: [prefix] });
    this.logger?.debug('CDN purge by prefix completed', { prefix, success: result.success });
    return result;
  }

  async purgeAll(): Promise<CdnPurgeResult> {
    this.logger?.warn('CDN purge everything initiated — this purges the ENTIRE zone cache');
    const result = await this.callPurgeApi({ purge_everything: true });
    this.logger?.info('CDN purge everything completed', { success: result.success });
    return result;
  }

  async ping(): Promise<boolean> {
    try {
      const res = await fetch(`${CLOUDFLARE_API_BASE}/zones/${this.config.zoneId}`, {
        headers: this.headers(),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  // ─── Private ──────────────────────────────────────────────────────────────

  private async callPurgeApi(body: Record<string, unknown>): Promise<CdnPurgeResult> {
    const url = `${CLOUDFLARE_API_BASE}/zones/${this.config.zoneId}/purge_cache`;

    for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
      try {
        const response = await fetch(url, {
          method:  'POST',
          headers: this.headers(),
          body:    JSON.stringify(body),
        });

        const data = await response.json() as { success: boolean; errors?: Array<{ message: string }> };

        if (!response.ok || !data.success) {
          const errMsg = data.errors?.map((e) => e.message).join(', ')
            ?? `HTTP ${response.status}`;

          if (attempt < this.maxRetries) {
            const delay = exponentialDelay(attempt, 500);
            this.logger?.warn(`CDN purge attempt ${attempt} failed: ${errMsg}. Retrying in ${delay}ms.`);
            await new Promise((r) => setTimeout(r, delay));
            continue;
          }

          return { success: false, error: errMsg };
        }

        return { success: true };
      } catch (err) {
        if (attempt === this.maxRetries) {
          return { success: false, error: String(err) };
        }
        const delay = exponentialDelay(attempt, 500);
        this.logger?.warn(`CDN purge attempt ${attempt} threw. Retrying in ${delay}ms.`);
        await new Promise((r) => setTimeout(r, delay));
      }
    }

    return { success: false, error: 'Max retries exceeded' };
  }

  private headers(): Record<string, string> {
    return {
      'Authorization': `Bearer ${this.config.apiToken}`,
      'Content-Type':  'application/json',
    };
  }
}

// ─── No-op CDN adapter (default when CDN is not configured) ──────────────────

/**
 * NoOpCdnAdapter
 *
 * Default CDN adapter when no CDN integration is configured.
 * All operations succeed immediately without making any API calls.
 * Swap for CloudflareCdnAdapter when ready.
 */
@Injectable()
export class NoOpCdnAdapter implements ICdnAdapter {
  async purgeByUrl(_urls: string[]): Promise<CdnPurgeResult>   { return { success: true }; }
  async purgeByPrefix(_prefix: string): Promise<CdnPurgeResult> { return { success: true }; }
  async purgeAll(): Promise<CdnPurgeResult>                    { return { success: true }; }
  async ping(): Promise<boolean>                               { return true; }
}
