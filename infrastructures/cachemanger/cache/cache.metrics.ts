import { Injectable, Inject, Optional } from '@nestjs/common';
import { CACHE_MODULE_OPTIONS, CACHE_METRICS_RECORDER } from './cache.constants';
import { CacheModuleOptions, CacheKey, CacheTag, CacheStats } from './cache.types';
import { isoNow } from './cache.utils';
import { CircuitBreakerSnapshot } from './cache-circuit-breaker';

// ─── Metric Types ─────────────────────────────────────────────────────────────

export type MetricLabels = Record<string, string>;

/**
 * The minimal interface a metrics backend must satisfy.
 *
 * Adapters for Prometheus (prom-client), Datadog (hot-shots), StatsD,
 * CloudWatch, OpenTelemetry, etc. all fit this shape.
 *
 * Wire up via: { provide: CACHE_METRICS_RECORDER, useValue: myMetricsClient }
 */
export interface ICacheMetricsRecorder {
  /**
   * Increment a counter by `value` (default: 1).
   * Use for: hits, misses, sets, deletes, errors, invalidations.
   */
  increment(metric: string, value?: number, labels?: MetricLabels): void;

  /**
   * Record a timing (in milliseconds).
   * Use for: get latency, set latency, factory execution time.
   */
  timing(metric: string, durationMs: number, labels?: MetricLabels): void;

  /**
   * Set a gauge to an absolute value.
   * Use for: totalKeys, memory usage, circuit breaker state.
   */
  gauge(metric: string, value: number, labels?: MetricLabels): void;
}

// ─── Metric Names ─────────────────────────────────────────────────────────────

export const CACHE_METRIC_NAMES = {
  // Counters
  HIT:                   'cache_hits_total',
  MISS:                  'cache_misses_total',
  SET:                   'cache_sets_total',
  DELETE:                'cache_deletes_total',
  EXPIRATION:            'cache_expirations_total',
  ERROR:                 'cache_errors_total',
  STAMPEDE_DEDUP:        'cache_stampede_deduplication_total',
  PATTERN_INVALIDATION:  'cache_pattern_invalidations_total',
  TAG_INVALIDATION:      'cache_tag_invalidations_total',
  CIRCUIT_OPEN:          'cache_circuit_open_total',
  L1_BACKFILL:           'cache_l1_backfill_total',
  DISTRIBUTED_BROADCAST: 'cache_distributed_broadcast_total',

  // Timings (milliseconds)
  GET_DURATION:          'cache_get_duration_ms',
  SET_DURATION:          'cache_set_duration_ms',
  FACTORY_DURATION:      'cache_factory_duration_ms',
  INVALIDATION_DURATION: 'cache_invalidation_duration_ms',

  // Gauges
  TOTAL_KEYS:            'cache_keys_total',
  HIT_RATIO:             'cache_hit_ratio',
  CIRCUIT_STATE:         'cache_circuit_state',   // 0=CLOSED, 1=HALF_OPEN, 2=OPEN
} as const;

export type CacheMetricName = (typeof CACHE_METRIC_NAMES)[keyof typeof CACHE_METRIC_NAMES];

@Injectable()
export class CacheMetricsService {
  private readonly recorder: ICacheMetricsRecorder | null;

  // ─── In-process rolling counters ─────────────────────────────────────────────
  // These run even when no external recorder is wired up.

  private hits                   = 0;
  private misses                 = 0;
  private sets                   = 0;
  private deletes                = 0;
  private expirations            = 0;
  private errors                 = 0;
  private stampedeDedup          = 0;
  private patternInvalidations   = 0;
  private tagInvalidations       = 0;
  private circuitOpenEvents      = 0;
  private l1Backfills            = 0;
  private distributedBroadcasts  = 0;

  private readonly startedAt = isoNow();

  constructor(
    @Optional()
    @Inject(CACHE_MODULE_OPTIONS)
    _options: CacheModuleOptions = {},

    @Optional()
    @Inject(CACHE_METRICS_RECORDER)
    recorder: ICacheMetricsRecorder | null = null,
  ) {
    this.recorder = recorder;
  }

  // ─── Counter recording ────────────────────────────────────────────────────────

  recordHit(key: CacheKey, layer?: 'L1' | 'L2'): void {
    this.hits++;
    this.emit('increment', CACHE_METRIC_NAMES.HIT, 1, { layer: layer ?? 'single' });
  }

  recordMiss(key: CacheKey): void {
    this.misses++;
    this.emit('increment', CACHE_METRIC_NAMES.MISS, 1, {});
  }

  recordSet(key: CacheKey, layer?: 'L1' | 'L2'): void {
    this.sets++;
    this.emit('increment', CACHE_METRIC_NAMES.SET, 1, { layer: layer ?? 'single' });
  }

  recordDelete(count = 1): void {
    this.deletes += count;
    this.emit('increment', CACHE_METRIC_NAMES.DELETE, count, {});
  }

  recordExpiration(count = 1): void {
    this.expirations += count;
    this.emit('increment', CACHE_METRIC_NAMES.EXPIRATION, count, {});
  }

  recordError(operation: string): void {
    this.errors++;
    this.emit('increment', CACHE_METRIC_NAMES.ERROR, 1, { operation });
  }

  recordStampedeDedup(key: CacheKey): void {
    this.stampedeDedup++;
    this.emit('increment', CACHE_METRIC_NAMES.STAMPEDE_DEDUP, 1, {});
  }

  recordPatternInvalidation(pattern: string, count: number): void {
    this.patternInvalidations++;
    this.emit('increment', CACHE_METRIC_NAMES.PATTERN_INVALIDATION, count, { pattern });
  }

  recordTagInvalidation(tag: CacheTag, count: number): void {
    this.tagInvalidations++;
    this.emit('increment', CACHE_METRIC_NAMES.TAG_INVALIDATION, count, { tag });
  }

  recordCircuitOpen(from: string, to: string): void {
    if (to === 'OPEN') this.circuitOpenEvents++;
    const stateMap = { CLOSED: 0, HALF_OPEN: 1, OPEN: 2 };
    const stateValue = stateMap[to as keyof typeof stateMap] ?? 0;
    this.emit('gauge', CACHE_METRIC_NAMES.CIRCUIT_STATE, stateValue, { from, to });
    if (to === 'OPEN') {
      this.emit('increment', CACHE_METRIC_NAMES.CIRCUIT_OPEN, 1, {});
    }
  }

  recordL1Backfill(key: CacheKey): void {
    this.l1Backfills++;
    this.emit('increment', CACHE_METRIC_NAMES.L1_BACKFILL, 1, {});
  }

  recordDistributedBroadcast(type: string): void {
    this.distributedBroadcasts++;
    this.emit('increment', CACHE_METRIC_NAMES.DISTRIBUTED_BROADCAST, 1, { type });
  }

  // ─── Timing recording ─────────────────────────────────────────────────────────

  recordGetDuration(durationMs: number, hit: boolean): void {
    this.emit('timing', CACHE_METRIC_NAMES.GET_DURATION, durationMs, {
      result: hit ? 'hit' : 'miss',
    });
  }

  recordSetDuration(durationMs: number): void {
    this.emit('timing', CACHE_METRIC_NAMES.SET_DURATION, durationMs, {});
  }

  recordFactoryDuration(durationMs: number, success: boolean): void {
    this.emit('timing', CACHE_METRIC_NAMES.FACTORY_DURATION, durationMs, {
      result: success ? 'success' : 'error',
    });
  }

  recordInvalidationDuration(durationMs: number, strategy: string): void {
    this.emit('timing', CACHE_METRIC_NAMES.INVALIDATION_DURATION, durationMs, { strategy });
  }

  // ─── Gauge recording ──────────────────────────────────────────────────────────

  recordTotalKeys(count: number, layer?: 'L1' | 'L2'): void {
    this.emit('gauge', CACHE_METRIC_NAMES.TOTAL_KEYS, count, { layer: layer ?? 'single' });
  }

  recordCircuitBreakerSnapshot(snapshot: CircuitBreakerSnapshot): void {
    const stateMap = { CLOSED: 0, HALF_OPEN: 1, OPEN: 2 };
    const value    = stateMap[snapshot.state] ?? 0;
    this.emit('gauge', CACHE_METRIC_NAMES.CIRCUIT_STATE, value, {});
  }

  // ─── Derived metrics ──────────────────────────────────────────────────────────

  /**
   * hitRatio()
   *
   * Returns the cache hit ratio as a number between 0 and 1.
   * Returns 0 if no requests have been made yet.
   */
  hitRatio(): number {
    const total = this.hits + this.misses;
    if (total === 0) return 0;
    return this.hits / total;
  }

  /**
   * errorRate()
   *
   * Returns the error rate as a fraction of total operations.
   */
  errorRate(): number {
    const total = this.hits + this.misses + this.sets + this.deletes;
    if (total === 0) return 0;
    return this.errors / total;
  }

  // ─── Snapshot ─────────────────────────────────────────────────────────────────

  /**
   * snapshot()
   *
   * Returns the full in-process metrics snapshot.
   * This is the data exposed via health endpoints and getStats() enrichment.
   * It runs even without an external recorder.
   */
  snapshot(): CacheMetricsSnapshot {
    return {
      hits:                  this.hits,
      misses:                this.misses,
      sets:                  this.sets,
      deletes:               this.deletes,
      expirations:           this.expirations,
      errors:                this.errors,
      stampedeDedup:         this.stampedeDedup,
      patternInvalidations:  this.patternInvalidations,
      tagInvalidations:      this.tagInvalidations,
      circuitOpenEvents:     this.circuitOpenEvents,
      l1Backfills:           this.l1Backfills,
      distributedBroadcasts: this.distributedBroadcasts,
      hitRatio:              this.hitRatio(),
      errorRate:             this.errorRate(),
      startedAt:             this.startedAt,
      capturedAt:            isoNow(),
    };
  }

  /**
   * publishGauges(stats)
   */
  publishGauges(stats: CacheStats, layer?: 'L1' | 'L2'): void {
    this.recordTotalKeys(stats.totalKeys, layer);
    this.emit('gauge', CACHE_METRIC_NAMES.HIT_RATIO, this.hitRatio(), {});
  }

  // ─── Private emit ─────────────────────────────────────────────────────────────

  private emit(
    method: 'increment' | 'timing' | 'gauge',
    metric: string,
    value:  number,
    labels: MetricLabels,
  ): void {
    if (!this.recorder) return;

    try {
      this.recorder[method](metric, value, labels);
    } catch {
      // Metric recording failure must NEVER affect cache operations
    }
  }
}

// ─── Snapshot shape ───────────────────────────────────────────────────────────

export interface CacheMetricsSnapshot {
  hits:                  number;
  misses:                number;
  sets:                  number;
  deletes:               number;
  expirations:           number;
  errors:                number;
  stampedeDedup:         number;
  patternInvalidations:  number;
  tagInvalidations:      number;
  circuitOpenEvents:     number;
  l1Backfills:           number;
  distributedBroadcasts: number;
  /** 0–1 ratio of hits to total read operations. */
  hitRatio:              number;
  /** 0–1 ratio of errors to total operations. */
  errorRate:             number;
  startedAt:             string;
  capturedAt:            string;
}
