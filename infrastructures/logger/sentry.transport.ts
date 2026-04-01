
import { ITransport } from './logger.interface';
import { LogEntry, LogLevel, TransportOptions } from './logger.types';
import { isLevelEnabled } from './logger.utils';

// ─── Minimal Sentry type surface ─────────────────────────────────────────────

interface SentryScope {
  setLevel(level: string): void;
  setTag(key: string, value: string): void;
  setContext(name: string, context: Record<string, unknown>): void;
  setExtra(key: string, value: unknown): void;
}

interface SentryClient {
  withScope(callback: (scope: SentryScope) => void): void;
  captureException(exception: unknown): string;
  captureMessage(message: string, level?: string): string;
}

// ─── Level map ────────────────────────────────────────────────────────────────

const SENTRY_LEVEL: Record<LogLevel, string> = {
  debug: 'debug',
  info:  'info',
  audit: 'info',
  warn:  'warning',
  error: 'error',
};

// ─── Options ──────────────────────────────────────────────────────────────────

export interface SentryTransportOptions extends TransportOptions {
  /** Minimum log level to forward to Sentry (default: 'error'). */
  level?: LogLevel;
  /**
   * Static tags attached to every Sentry event (values must be strings).
   * Typical: { service: 'api', version: '2.1.0', region: 'us-east-1' }
   */
  tags?: Record<string, string>;
  /** Attach log metadata as Sentry "extra" context (default: true). */
  attachMetadata?: boolean;
  /**
   * Max string value length in metadata before truncation.
   * Prevents giant blobs hitting Sentry's 8 KB event limit. Default: 512.
   */
  maxValueLength?: number;
}

// ─── Transport ────────────────────────────────────────────────────────────────

export class SentryTransport implements ITransport {
  readonly name = 'SentryTransport';
  readonly options: SentryTransportOptions;

  private readonly minLevel: LogLevel;
  private readonly tags: Record<string, string>;
  private readonly attachMetadata: boolean;
  private readonly maxValueLength: number;

  private _sentry: SentryClient | null | undefined = undefined;

  constructor(options: SentryTransportOptions = {}) {
    this.options        = options;
    this.minLevel       = options.level          ?? 'error';
    this.tags           = options.tags           ?? {};
    this.attachMetadata = options.attachMetadata ?? true;
    this.maxValueLength = options.maxValueLength ?? 512;
  }

  // ─── ITransport ─────────────────────────────────────────────────────────────

  write(entry: LogEntry): void {
    if (this.options.silent) return;
    if (!isLevelEnabled(entry.level, this.minLevel)) return;

    const sentry = this.getSentryClient();
    if (!sentry) return;

    sentry.withScope((scope: SentryScope) => {
      // ── Scope setup ────────────────────────────────────────────────────────

      scope.setLevel(SENTRY_LEVEL[entry.level]);

      if (entry.context)   scope.setTag('logger.context', entry.context);
      if (entry.requestId) scope.setTag('requestId', entry.requestId);
      if (entry.httpMethod) scope.setTag('http.method', entry.httpMethod);
      if (entry.url)        scope.setTag('http.url', entry.url);
      if (entry.statusCode !== undefined) {
        scope.setTag('http.status_code', String(entry.statusCode));
      }

      for (const [k, v] of Object.entries(this.tags)) {
        scope.setTag(k, v);
      }

      if (this.attachMetadata && entry.metadata) {
        scope.setContext('log_metadata', this.truncateValues(entry.metadata));
      }

      if (entry.durationMs !== undefined) {
        scope.setExtra('durationMs', entry.durationMs);
      }

      // ── Capture ────────────────────────────────────────────────────────────

      if (entry.stack) {
        const reconstructed = new Error(entry.message);
        reconstructed.name  = entry.metadata?.['error']
          ? String((entry.metadata['error'] as Record<string, unknown>)['name'] ?? 'Error')
          : 'Error';
        reconstructed.stack = entry.stack;
        sentry.captureException(reconstructed);
      } else {
        sentry.captureMessage(entry.message, SENTRY_LEVEL[entry.level]);
      }
    });
  }

  isInitialized(): boolean {
    return this.getSentryClient() !== null;
  }

  // ─── Private ─────────────────────────────────────────────────────────────────

  private getSentryClient(): SentryClient | null {
    if (this._sentry !== undefined) return this._sentry;

    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const Sentry = require('@sentry/node') as Record<string, unknown>;

      // ── @sentry/node v7: getCurrentHub() returns the hub (SentryClient-like) ─
      if (typeof Sentry['getCurrentHub'] === 'function') {
        const hub = (Sentry['getCurrentHub'] as () => unknown)();
        if (hub && typeof (hub as Record<string, unknown>)['withScope'] === 'function') {
          this._sentry = hub as SentryClient;
          return this._sentry;
        }
      }

      // ── @sentry/node v8: module-level functions ────────────────────────────

      if (
        typeof Sentry['withScope']        === 'function' &&
        typeof Sentry['captureException'] === 'function' &&
        typeof Sentry['captureMessage']   === 'function'
      ) {
        this._sentry = {
          withScope:        (Sentry['withScope']        as SentryClient['withScope']).bind(Sentry),
          captureException: (Sentry['captureException'] as SentryClient['captureException']).bind(Sentry),
          captureMessage:   (Sentry['captureMessage']   as SentryClient['captureMessage']).bind(Sentry),
        };
        return this._sentry;
      }

      // Sentry package present but no compatible API surface found
      process.stderr.write(
        '[SentryTransport] @sentry/node loaded but no compatible API found ' +
        '(checked v7 getCurrentHub and v8 module-level functions). ' +
        'Ensure Sentry.init() was called before the transport is used.\n',
      );
      this._sentry = null;
    } catch {
      // @sentry/node not installed — degrade silently
      this._sentry = null;
    }

    return this._sentry;
  }

  private truncateValues(obj: Record<string, unknown>): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === 'string' && v.length > this.maxValueLength) {
        result[k] = v.slice(0, this.maxValueLength) + '…';
      } else {
        result[k] = v;
      }
    }
    return result;
  }
}
