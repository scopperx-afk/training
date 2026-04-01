// src/infrastructure/metrics/index.ts
export { MetricsModule }             from './metrics.module';
export { MetricsAdapter }            from './metrics.adapter';
export { MetricsHealthIndicator }    from './metrics.health';
export { metricsConfig }             from './metrics.config';
export { METRICS_ADAPTER_NAME, METRICS_MODULE_OPTIONS } from './metrics.constants';

// Adapters (import only when wiring a specific implementation)
export { NoopMetricsAdapter }        from './noop-metrics.adapter';
export { PrometheusMetricsAdapter }  from './prometheus-metrics.adapter';
export { StatsDMetricsAdapter }      from './statsd-metrics.adapter';

// Types
export type { IMetricsAdapter, MetricLabels } from './metrics.interface';
export type { MetricsConfig }                 from './metrics.config';
export type { MetricsAdapterName }            from './metrics.constants';
