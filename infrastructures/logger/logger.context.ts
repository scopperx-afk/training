import { Injectable } from '@nestjs/common';
import { AsyncLocalStorage } from 'async_hooks';
import { IAsyncStore, IRequestContext } from './logger.interface';

@Injectable()
export class LoggerContextService {
  private readonly storage = new AsyncLocalStorage<IAsyncStore>();

  // ─── Store lifecycle ──────────────────────────────────────────────────────

  run<T>(store: IAsyncStore, callback: () => T): T {
    return this.storage.run(store, callback);
  }

  /**
   * Reads the entire store for the current async context.
   * Returns undefined outside a run() scope.
   */
  getStore(): IAsyncStore | undefined {
    return this.storage.getStore();
  }

  // ─── Convenience accessors ────────────────────────────────────────────────

  getRequestContext(): IRequestContext | undefined {
    return this.storage.getStore()?.requestContext;
  }

  getRequestId(): string | undefined {
    return this.getRequestContext()?.requestId;
  }
  patch(patch: Partial<IAsyncStore>): void {
    const store = this.storage.getStore();
    if (store) Object.assign(store, patch);
  }

  patchRequestContext(patch: Partial<IRequestContext>): void {
    const store = this.storage.getStore();
    if (store?.requestContext) {
      Object.assign(store.requestContext, patch);
    }
  }
}
