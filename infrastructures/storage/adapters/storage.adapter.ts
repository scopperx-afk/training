/**
 * adapters/storage.adapter.ts
 *
 * Abstract class serving as both the NestJS DI token and the base contract
 * for all storage adapter implementations.
 *
 * NestJS-idiomatic DI pattern:
 *   constructor(private readonly adapter: StorageAdapter) {}
 *
 * Binding:
 *   { provide: StorageAdapter, useClass: R2StorageAdapter }
 *
 * To swap:
 *   { provide: StorageAdapter, useClass: GcsStorageAdapter }  // zero consumer changes
 */

import { IStorageAdapter } from '../storage.interface';
import {
  DeleteOptions, SignedDownloadUrlOptions, SignedUploadUrlOptions,
  ObjectMetadata, CopyOptions, StorageStats, StorageHealthSnapshot,
  UploadOptions,
} from '../storage.types';

export abstract class StorageAdapter implements IStorageAdapter {
  abstract upload(
    buffer:      Buffer,
    key:         string,
    contentType: string,
    options?:    Pick<UploadOptions, 'cacheControl' | 'metadata' | 'visibility'>,
  ): Promise<void>;

  abstract delete(key: string, options?: DeleteOptions): Promise<void>;
  abstract exists(key: string): Promise<boolean>;
  abstract getMetadata(key: string): Promise<ObjectMetadata>;

  abstract getSignedDownloadUrl(
    key:     string,
    options: Required<Pick<SignedDownloadUrlOptions, 'expiresInSeconds'>>,
  ): Promise<string>;

  abstract getSignedUploadUrl(options: SignedUploadUrlOptions): Promise<string>;
  abstract copy(sourceKey: string, destinationKey: string, options?: CopyOptions): Promise<void>;
  abstract getStats(): Promise<StorageStats>;
  abstract getHealthSnapshot(): Promise<StorageHealthSnapshot>;

  onInit?():    void | Promise<void>;
  onDestroy?(): void | Promise<void>;
}
