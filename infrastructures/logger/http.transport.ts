import * as https from 'https';
import * as http  from 'http';
import * as urlModule from 'url';
import { ITransport } from './logger.interface';
import { LogEntry, LogLevel, TransportOptions } from './logger.types';
import { isLevelEnabled, formatAsJson } from './logger.utils';

// ─── Circuit Breaker ─────────────────────────────────────────────────────────

type CircuitState = 'closed' | 'open' | 'half-open';

export interface CircuitBreakerOptions {
  /**
   * Consecutive failures required to trip the circuit.
   * Default: 5
   */
  failureThreshold?: number;
  /**
   * Consecutive successes in half-open state required to re-close.
   * Default: 2
   */
  successThreshold?: number;
  /**
   * Milliseconds to wait in open state before attempting half-open.
   * Default: 60_000 (1 minute)
   */
  resetTimeoutMs?: number;
}

export interface CircuitBreakerStats {
  state: CircuitState;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  openedAt: number | null;
  msUntilHalfOpen: number | null;
}

class CircuitBreaker {
  private state: CircuitState = 'closed';
  private failures   = 0;
  private successes  = 0;
  private openedAt   = 0;

  private readonly failureThreshold: number;
  private readonly successThreshold: number;
  private readonly resetTimeoutMs: number;

  constructor(opts: CircuitBreakerOptions = {}) {
    this.failureThreshold = opts.failureThreshold ?? 5;
    this.successThreshold = opts.successThreshold ?? 2;
    this.resetTimeoutMs   = opts.resetTimeoutMs   ?? 60_000;
  }

  /**
   * Returns true when the circuit should BLOCK a request.
   * Side-effect: transitions OPEN → HALF_OPEN when the reset timeout elapses.
   */
  isOpen(): boolean {
    if (this.state !== 'open') return false;

    const elapsed = Date.now() - this.openedAt;
    if (elapsed >= this.resetTimeoutMs) {
      this.state    = 'half-open';
      this.successes = 0;
      process.stderr.write(
        `[HttpTransport] Circuit breaker → half-open (was open for ${Math.round(elapsed / 1000)}s)\n`,
      );
      return false; // allow test request through
    }

    return true;
  }

  /** Call after every successful HTTP send. */
  onSuccess(): void {
    this.failures = 0;

    if (this.state === 'half-open') {
      this.successes += 1;
      if (this.successes >= this.successThreshold) {
        this.state = 'closed';
        process.stderr.write('[HttpTransport] Circuit breaker → closed\n');
      }
    }
  }

  /** Call after every failed HTTP send (including final retry exhaustion). */
  onFailure(): void {
    this.successes = 0;
    this.failures += 1;

    if (this.state !== 'open' && this.failures >= this.failureThreshold) {
      this.state    = 'open';
      this.openedAt = Date.now();
      process.stderr.write(
        `[HttpTransport] Circuit breaker → open after ${this.failures} consecutive failures\n`,
      );
    }
  }

  getStats(): CircuitBreakerStats {
    const now = Date.now();
    return {
      state:                this.state,
      consecutiveFailures:  this.failures,
      consecutiveSuccesses: this.successes,
      openedAt:             this.state === 'open' ? this.openedAt : null,
      msUntilHalfOpen:
        this.state === 'open'
          ? Math.max(0, this.resetTimeoutMs - (now - this.openedAt))
          : null,
    };
  }
}

// ─── Options ──────────────────────────────────────────────────────────────────

export interface HttpTransportOptions extends TransportOptions {
  /** Full endpoint URL (http or https) */
  url: string;
  /** HTTP method (default: 'POST') */
  method?: 'POST' | 'PUT';
  /** Static request headers (auth, content-type, org ID, etc.) */
  headers?: Record<string, string>;
  /** Max entries per batch request (default: 50) */
  batchSize?: number;
  /** Max ms to buffer entries before flushing (default: 5_000) */
  flushIntervalMs?: number;
  /** Max consecutive retry attempts on failure (default: 3) */
  maxRetries?: number;
  /** Max entries to buffer before dropping oldest (default: 1_000) */
  maxQueueSize?: number;
  /**
   * Max total queue memory in bytes before dropping oldest entries.
   * Guards against a small number of very large log entries exhausting heap.
   * Default: 10 MB
   */
  maxQueueBytes?: number;
  /** Per-request timeout in ms (default: 10_000) */
  timeoutMs?: number;
  /**
   * Transform the batch into the vendor-specific request body.
   * Default: JSON array of parsed log entry objects.
   */
  serialize?: (entries: LogEntry[]) => string;
  /**
   * Content-Type header value (default: 'application/json').
   */
  contentType?: string;
  /** Circuit breaker configuration (see CircuitBreakerOptions). */
  circuitBreaker?: CircuitBreakerOptions;
}

// ─── Transport ────────────────────────────────────────────────────────────────

export class HttpTransport implements ITransport {
  readonly name = 'HttpTransport';
  readonly options: HttpTransportOptions;

  private readonly minLevel: LogLevel;
  private readonly batchSize: number;
  private readonly maxQueueSize: number;
  private readonly maxQueueBytes: number;
  private readonly maxRetries: number;
  private readonly timeoutMs: number;
  private readonly flushIntervalMs: number;
  private readonly contentType: string;
  private readonly serialize: (entries: LogEntry[]) => string;
  private readonly parsedUrl: urlModule.URL;
  private readonly circuit: CircuitBreaker;

  private queue: LogEntry[]    = [];
  /** Approximate byte footprint of all entries currently in the queue. */
  private queueBytes           = 0;
  private flushTimer: NodeJS.Timeout | null = null;
  private isClosed             = false;
  private inFlightFlush: Promise<void> | null = null;

  private readonly stats = {
    enqueued: 0,
    dropped:  0,
    sent:     0,
    failed:   0,
  };

  constructor(options: HttpTransportOptions) {
    this.options         = options;
    this.minLevel        = options.level           ?? 'info';
    this.batchSize       = options.batchSize        ?? 50;
    this.maxQueueSize    = options.maxQueueSize     ?? 1_000;
    this.maxQueueBytes   = options.maxQueueBytes    ?? 10 * 1024 * 1024; // 10 MB
    this.maxRetries      = options.maxRetries       ?? 3;
    this.timeoutMs       = options.timeoutMs        ?? 10_000;
    this.flushIntervalMs = options.flushIntervalMs  ?? 5_000;
    this.contentType     = options.contentType      ?? 'application/json';
    this.parsedUrl       = new urlModule.URL(options.url);
    this.circuit         = new CircuitBreaker(options.circuitBreaker);

    this.serialize = options.serialize ?? ((entries) =>
      JSON.stringify(entries.map((e) => JSON.parse(formatAsJson(e))))
    );

    this.scheduleFlush();
  }

  // ─── ITransport ─────────────────────────────────────────────────────────────

  write(entry: LogEntry): void {
    if (this.isClosed || this.options.silent) return;
    if (!isLevelEnabled(entry.level, this.minLevel)) return;

    // Circuit open → fast-drop to avoid buffering during an outage
    if (this.circuit.isOpen()) {
      this.stats.dropped += 1;
      return;
    }

    const entryBytes = this.estimateBytes(entry);

    // ── Backpressure: drop oldest when either limit is exceeded ───────────────
    while (
      this.queue.length > 0 &&
      (this.queue.length >= this.maxQueueSize ||
       this.queueBytes + entryBytes > this.maxQueueBytes)
    ) {
      const evicted = this.queue.shift()!;
      this.queueBytes = Math.max(0, this.queueBytes - this.estimateBytes(evicted));
      this.stats.dropped += 1;
    }

    if (this.queue.length === 0 && entryBytes > this.maxQueueBytes) {
      // Single entry is larger than the entire byte quota — drop it immediately
      process.stderr.write(
        `[HttpTransport] Entry of ${entryBytes} bytes exceeds maxQueueBytes ` +
        `(${this.maxQueueBytes}) — dropped\n`,
      );
      this.stats.dropped += 1;
      return;
    }

    this.queue.push(entry);
    this.queueBytes  += entryBytes;
    this.stats.enqueued += 1;

    if (this.queue.length >= this.batchSize) {
      this.triggerFlush();
    }
  }

  async close(): Promise<void> {
    // Step 1 — stop periodic timer
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }

    // Step 2 — wait for any in-flight flush (write() still works during this await)
    if (this.inFlightFlush) await this.inFlightFlush;

    // Step 3 — seal the queue
    this.isClosed = true;

    // Step 4 — drain remaining entries (circuit-open entries are dropped here too)
    while (this.queue.length > 0) {
      await this.flush();
    }
  }

  /**
   * Returns current transport health for monitoring / health checks.
   */
  getHealth(): {
    queueSize:  number;
    queueBytes: number;
    circuit:    CircuitBreakerStats;
    stats:      Readonly<typeof this.stats>;
  } {
    return {
      queueSize:  this.queue.length,
      queueBytes: this.queueBytes,
      circuit:    this.circuit.getStats(),
      stats:      { ...this.stats },
    };
  }

  // ─── Private: scheduling ─────────────────────────────────────────────────────

  private scheduleFlush(): void {
    this.flushTimer = setTimeout(() => {
      this.triggerFlush().finally(() => {
        if (!this.isClosed) this.scheduleFlush();
      });
    }, this.flushIntervalMs);

    this.flushTimer.unref?.();
  }

  private triggerFlush(): Promise<void> {
    if (this.inFlightFlush) return this.inFlightFlush;
    this.inFlightFlush = this.flush().finally(() => {
      this.inFlightFlush = null;
    });
    return this.inFlightFlush;
  }

  private async flush(): Promise<void> {
    if (this.queue.length === 0) return;

    const batch      = this.queue.splice(0, this.batchSize);
    const batchBytes = batch.reduce((sum, e) => sum + this.estimateBytes(e), 0);
    this.queueBytes  = Math.max(0, this.queueBytes - batchBytes);

    await this.sendWithRetry(batch, 0);
  }

  // ─── Private: HTTP ───────────────────────────────────────────────────────────

  private async sendWithRetry(batch: LogEntry[], attempt: number): Promise<void> {
    // Re-check circuit before each attempt (may have opened mid-retry)
    if (this.circuit.isOpen()) {
      this.stats.dropped += batch.length;
      process.stderr.write(
        `[HttpTransport] Circuit open — batch of ${batch.length} dropped during retry\n`,
      );
      return;
    }

    try {
      await this.send(batch);
      this.circuit.onSuccess();
      this.stats.sent += batch.length;
    } catch (err) {
      this.circuit.onFailure();

      if (attempt < this.maxRetries && !this.circuit.isOpen()) {
        const delayMs = Math.min(500 * 2 ** attempt, 30_000);
        await sleep(delayMs);
        return this.sendWithRetry(batch, attempt + 1);
      }

      this.stats.failed += batch.length;
      process.stderr.write(
        `[HttpTransport] Batch of ${batch.length} entries lost after ` +
        `${attempt} attempt(s): ${String(err)}\n`,
      );
    }
  }

  private send(batch: LogEntry[]): Promise<void> {
    return new Promise((resolve, reject) => {
      const body    = this.serialize(batch);
      const bodyBuf = Buffer.from(body, 'utf8');
      const isHttps = this.parsedUrl.protocol === 'https:';
      const lib     = isHttps ? https : http;

      const reqOptions: http.RequestOptions = {
        hostname: this.parsedUrl.hostname,
        port:     this.parsedUrl.port || (isHttps ? 443 : 80),
        path:     this.parsedUrl.pathname + this.parsedUrl.search,
        method:   this.options.method ?? 'POST',
        headers:  {
          'Content-Type':   this.contentType,
          'Content-Length': bodyBuf.length,
          ...this.options.headers,
        },
      };

      const req = lib.request(reqOptions, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode >= 400) {
          reject(new Error(`HTTP ${res.statusCode} from ${this.options.url}`));
        } else {
          resolve();
        }
      });

      req.setTimeout(this.timeoutMs, () => {
        req.destroy(new Error(
          `Request to ${this.options.url} timed out after ${this.timeoutMs}ms`,
        ));
      });

      req.on('error', reject);
      req.write(bodyBuf);
      req.end();
    });
  }

  // ─── Private: utils ──────────────────────────────────────────────────────────
  private estimateBytes(entry: LogEntry): number {
    try {
      return Buffer.byteLength(JSON.stringify(entry), 'utf8');
    } catch {
      return 512; // safe fallback for non-serializable entries
    }
  }
}

// ─── Utils ───────────────────────────────────────────────────────────────────

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
