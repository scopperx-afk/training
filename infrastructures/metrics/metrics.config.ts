// src/infrastructure/metrics/metrics.config.ts
import { registerAs } from '@nestjs/config';
import { MetricsAdapterName, METRICS_ADAPTER_NAME } from './metrics.constants';

export interface MetricsConfig {
  /** Which adapter to use. Defaults to 'noop' (safe for dev/test). */
  adapter: MetricsAdapterName;

  /** Global prefix prepended to every metric name: `${prefix}.${metric}` */
  prefix: string;

  /** Default labels added to every metric emitted by this process */
  defaultLabels: Record<string, string>;

  prometheus: {
    /** Port the /metrics HTTP server listens on */
    port:           number;
    /** Path served by the metrics endpoint */
    path:           string;
    collectDefaults: boolean;
  };

  statsd: {
    host:          string;
    port:          number;
    flushIntervalMs: number;
  };
}

export const metricsConfig = registerAs('metrics', (): MetricsConfig => ({
  adapter: (process.env['METRICS_ADAPTER'] ?? METRICS_ADAPTER_NAME.NOOP) as MetricsAdapterName,

  prefix: process.env['METRICS_PREFIX'] ?? 'app',

  defaultLabels: {
    service: process.env['SERVICE_NAME']   ?? 'api',
    env:     process.env['NODE_ENV']        ?? 'development',
    version: process.env['SERVICE_VERSION'] ?? 'unknown',
  },

  prometheus: {
    port:            parseInt(process.env['PROMETHEUS_PORT']  ?? '9090', 10),
    path:            process.env['PROMETHEUS_PATH']           ?? '/metrics',
    collectDefaults: process.env['PROMETHEUS_DEFAULTS']       !== 'false',
  },

  statsd: {
    host:            process.env['STATSD_HOST']               ?? 'localhost',
    port:            parseInt(process.env['STATSD_PORT']       ?? '8125', 10),
    flushIntervalMs: parseInt(process.env['STATSD_FLUSH_MS']  ?? '10000', 10),
  },
}));
