import { Injectable, Optional } from '@nestjs/common';
import { ITransport } from './logger.interface';
import { LogEntry, LogLevel, TransportOptions } from './logger.types';

// ─── Optional prom-client types (we import lazily to avoid hard dependency) ──

type PromCounter = { inc(labels?: Record<string, string | number>): void };
type PromRegistry = {
  registerMetric(metric: unknown): void;
};

export interface MetricsRegistryProvider {
  getCounter(name: string, help: string, labels: string[]): PromCounter;
}

// ─── Options ──────────────────────────────────────────────────────────────────

export interface LoggerMetricsOptions extends TransportOptions {
  /** Use prom-client for metrics collection (default: false) */
  usePromClient?: boolean;
  /** Custom prefix for metric names (default: '') */
  prefix?: string;
}

// ─── Transport ────────────────────────────────────────────────────────────────

@Injectable()
export class LoggerMetricsTransport implements ITransport {
  readonly name = 'LoggerMetricsTransport';
  readonly options: LoggerMetricsOptions;

  private readonly prefix: string;

  /** In-process fallback counters — used when prom-client is absent */
  private readonly inProcess: Record<string, number> = {
    debug: 0, info: 0, audit: 0, warn: 0, error: 0,
    transport_errors: 0,
  };

  /** prom-client counter (lazily initialised) */
  private promCounter: PromCounter | null = null;
  private promErrorCounter: PromCounter | null = null;

  constructor(
    @Optional() options?: LoggerMetricsOptions,
  ) {
    this.options = options ?? {};
    this.prefix  = this.options.prefix ?? '';

    if (this.options.usePromClient) {
      this.initPromClient();
    }
  }

  // ─── ITransport ─────────────────────────────────────────────────────────────

  write(entry: LogEntry): void {
    if (this.options.silent) return;

    if (this.promCounter) {
      this.promCounter.inc({ level: entry.level });
    } else {
      this.inProcess[entry.level] = (this.inProcess[entry.level] ?? 0) + 1;
    }
  }

  /**
   * Call this from LoggerService when a transport write fails.
   */
  incrementTransportError(): void {
    if (this.promErrorCounter) {
      this.promErrorCounter.inc();
    } else {
      this.inProcess['transport_errors'] += 1;
    }
  }

  // ─── Snapshot (in-process mode) ──────────────────────────────────────────────

  /**
   * Returns a snapshot of in-process counters.
   * For building lightweight /metrics or health-check responses without prom-client.
   */
  getSnapshot(): Readonly<Record<string, number>> {
    return { ...this.inProcess };
  }

  /**
   * Returns counts broken down by level, for health indicators.
   */
  getLevelCounts(): Record<LogLevel, number> {
    return {
      debug: this.inProcess['debug'] ?? 0,
      info:  this.inProcess['info']  ?? 0,
      audit: this.inProcess['audit'] ?? 0,
      warn:  this.inProcess['warn']  ?? 0,
      error: this.inProcess['error'] ?? 0,
    };
  }

  // ─── prom-client bootstrap ───────────────────────────────────────────────────

  private initPromClient(): void {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const client = require('prom-client') as {
        Counter: new (opts: {
          name: string; help: string; labelNames: string[];
        }) => PromCounter;
        register: PromRegistry;
      };

      const name = `${this.prefix}log_entries_total`;
      this.promCounter = new client.Counter({
        name,
        help: 'Total number of log entries processed, partitioned by log level.',
        labelNames: ['level'],
      });

      const errName = `${this.prefix}log_transport_errors_total`;
      this.promErrorCounter = new client.Counter({
        name: errName,
        help: 'Total number of logger transport write failures.',
        labelNames: [],
      });
    } catch {
      process.stderr.write(
        '[LoggerMetricsTransport] prom-client not available — falling back to in-process counters\n',
      );
    }
  }
}
