// src/infrastructure/metrics/metrics.constants.ts

export const METRICS_MODULE_OPTIONS = Symbol('METRICS_MODULE_OPTIONS');

/**
 * Metrics flush interval in milliseconds.
 * Applies to adapters that batch metrics before sending (StatsD, etc.).
 */
export const METRICS_FLUSH_INTERVAL_MS = 10_000;

/**
 * Maximum label cardinality per metric.
 * High cardinality (e.g. per-user-id labels) causes memory explosion in
 * Prometheus/StatsD. Enforced at adapter level.
 */
export const METRICS_MAX_LABEL_VALUES = 50;

export const METRICS_ADAPTER_NAME = {
  NOOP:       'noop',
  PROMETHEUS: 'prometheus',
  STATSD:     'statsd',
} as const;

export type MetricsAdapterName =
  (typeof METRICS_ADAPTER_NAME)[keyof typeof METRICS_ADAPTER_NAME];
