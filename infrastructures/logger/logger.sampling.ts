import { LogLevel, LogEntry } from './logger.types';

// ─── Types ────────────────────────────────────────────────────────────────────

export type SamplingRates = Partial<Record<LogLevel, number>>;

export interface SamplingOptions {
  /**
   * Sampling rate per level (0 = log nothing, 1 = log everything).
   * Rates for 'warn', 'error', and 'audit' default to 1 and cannot go below 1.
   */
  rates: SamplingRates;

  /**
   * Context strings that should never be sampled.
   * Matched against entry.context (exact string equality).
   */
  alwaysLogContexts?: string[];

  /**
   * When true, any log entry with a requestId is never sampled.
   * Ensures full request traces are preserved for debugging.
   * Default: false.
   */
  alwaysLogRequests?: boolean;

  /**
   * When true, the first entry at any level always passes through,
   * regardless of the sampling rate.
   * Default: true.
   */
  alwaysLogFirst?: boolean;
}

// ─── Defaults ─────────────────────────────────────────────────────────────────

const SAFE_DEFAULTS: Record<LogLevel, number> = {
  debug: 0.05,
  info:  0.2,
  audit: 1,
  warn:  1,
  error: 1,
};

const UNCAPPED_LEVELS = new Set<LogLevel>(['warn', 'error', 'audit']);

// ─── Sampler ──────────────────────────────────────────────────────────────────

export class LogSampler {
  private readonly rates: Record<LogLevel, number>;
  private readonly alwaysLogContexts: Set<string>;
  private readonly alwaysLogRequests: boolean;
  private readonly alwaysLogFirst: boolean;

  /** Monotonically increasing per-level counters for deterministic sampling */
  private readonly counters: Record<LogLevel, number> = {
    debug: 0, info: 0, audit: 0, warn: 0, error: 0,
  };

  /** Tracks how many entries were dropped per level (for observability) */
  private readonly dropped: Record<LogLevel, number> = {
    debug: 0, info: 0, audit: 0, warn: 0, error: 0,
  };

  constructor(options: SamplingOptions) {
    this.alwaysLogContexts = new Set(options.alwaysLogContexts ?? []);
    this.alwaysLogRequests = options.alwaysLogRequests ?? false;
    this.alwaysLogFirst    = options.alwaysLogFirst    ?? true;

    this.rates = {} as Record<LogLevel, number>;

    for (const level of Object.keys(SAFE_DEFAULTS) as LogLevel[]) {
      const provided = options.rates[level];
      // Critical levels are always 100% — cannot be overridden
      if (UNCAPPED_LEVELS.has(level)) {
        this.rates[level] = 1;
      } else {
        this.rates[level] = Math.max(0, Math.min(1, provided ?? SAFE_DEFAULTS[level]));
      }
    }
  }

  // ─── Core decision ──────────────────────────────────────────────────────────

  /**
   * Returns true if the entry should be written to transports.
   * Call this before every transport.write().
   */
  shouldLog(entry: LogEntry): boolean {
    const rate = this.rates[entry.level] ?? 1;

    // Fast path — level is always 100%
    if (rate >= 1) return true;

    // Context pin
    if (entry.context && this.alwaysLogContexts.has(entry.context)) return true;

    // Request pin
    if (this.alwaysLogRequests && entry.requestId) return true;

    const counter = ++this.counters[entry.level];

    // First-entry guarantee
    if (this.alwaysLogFirst && counter === 1) return true;

    // Deterministic modulo sampling
    const sampleEvery = Math.round(1 / rate);
    const passes = counter % sampleEvery === 0;

    if (!passes) {
      this.dropped[entry.level] += 1;
    }

    return passes;
  }

  // ─── Observability ──────────────────────────────────────────────────────────

  /** How many entries have been evaluated per level */
  getTotalCounts(): Record<LogLevel, number> {
    return { ...this.counters };
  }

  /** How many entries were dropped (not sent to transports) per level */
  getDroppedCounts(): Record<LogLevel, number> {
    return { ...this.dropped };
  }

  /** Effective sampling rates (post-clamping) */
  getEffectiveRates(): Record<LogLevel, number> {
    return { ...this.rates };
  }

  /** Resets all counters (useful in tests) */
  reset(): void {
    for (const level of Object.keys(this.counters) as LogLevel[]) {
      this.counters[level] = 0;
      this.dropped[level]  = 0;
    }
  }
}
