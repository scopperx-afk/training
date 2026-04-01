
import { StorageModuleOptions } from './storage.types';
import { StorageConfigError }   from './storage.errors';

// ─── Required environment variables ──────────────────────────────────────────

const REQUIRED_KEYS = [
  'R2_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET_NAME',
] as const;

// ─── Factory for use with @nestjs/config ConfigService ───────────────────────

export function storageConfigFactory(
  configService: { get<T = string>(key: string): T | undefined },
): StorageModuleOptions {
  // Validate required fields
  for (const key of REQUIRED_KEYS) {
    if (!configService.get(key)) {
      throw new StorageConfigError(key, 'Environment variable is required but not set');
    }
  }

  const accountId       = configService.get<string>('R2_ACCOUNT_ID')!;
  const accessKeyId     = configService.get<string>('R2_ACCESS_KEY_ID')!;
  const secretAccessKey = configService.get<string>('R2_SECRET_ACCESS_KEY')!;
  const bucketName      = configService.get<string>('R2_BUCKET_NAME')!;

  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucketName,
    endpoint:                   configService.get('R2_ENDPOINT'),
    publicBaseUrl:              configService.get('R2_PUBLIC_URL') || configService.get('CDN_URL'),
    signedUrlExpiresInSeconds:  Number(configService.get('R2_SIGNED_URL_TTL') ?? 3600),
    defaultVisibility:          (configService.get('STORAGE_DEFAULT_VISIBILITY') as 'public' | 'private') ?? 'private',
    keyPrefix:                  configService.get('STORAGE_KEY_PREFIX'),
    safeMode:                   configService.get('STORAGE_SAFE_MODE') !== 'false',
    maxRetries:                 Number(configService.get('STORAGE_MAX_RETRIES') ?? 3),
    retryBaseDelayMs:           Number(configService.get('STORAGE_RETRY_DELAY_MS') ?? 500),
    signedUrlCacheTtlSeconds:   Number(configService.get('STORAGE_SIGNED_URL_CACHE_TTL') ?? 0),
    maxFileSizeBytes: {
      image: Number(configService.get('STORAGE_MAX_IMAGE_BYTES') ?? 10  * 1024 * 1024),
      video: Number(configService.get('STORAGE_MAX_VIDEO_BYTES') ?? 200 * 1024 * 1024),
      pdf:   Number(configService.get('STORAGE_MAX_PDF_BYTES')   ?? 25  * 1024 * 1024),
    },
  };
}

// ─── Validation helper ────────────────────────────────────────────────────────

export function validateStorageConfig(options: StorageModuleOptions): void {
  if (!options.accountId?.trim()) {
    throw new StorageConfigError('accountId', 'Required. Set R2_ACCOUNT_ID.');
  }
  if (!options.accessKeyId?.trim()) {
    throw new StorageConfigError('accessKeyId', 'Required. Set R2_ACCESS_KEY_ID.');
  }
  if (!options.secretAccessKey?.trim()) {
    throw new StorageConfigError('secretAccessKey', 'Required. Set R2_SECRET_ACCESS_KEY.');
  }
  if (!options.bucketName?.trim()) {
    throw new StorageConfigError('bucketName', 'Required. Set R2_BUCKET_NAME.');
  }
  if (options.signedUrlExpiresInSeconds !== undefined && options.signedUrlExpiresInSeconds < 60) {
    throw new StorageConfigError(
      'signedUrlExpiresInSeconds',
      'Must be at least 60 seconds.',
    );
  }
  if (options.maxRetries !== undefined && (options.maxRetries < 0 || options.maxRetries > 10)) {
    throw new StorageConfigError('maxRetries', 'Must be between 0 and 10.');
  }
}

export function resolveEndpoint(options: Pick<StorageModuleOptions, 'accountId' | 'endpoint'>): string {
  if (options.endpoint) return options.endpoint;
  return `https://${options.accountId}.r2.cloudflarestorage.com`;
}
