/**
 * metrics/metrics.module.ts
 *
 * FIX C4 — Metrics Not Wired to Module Recorders:
 *
 *   Previously the module comment said:
 *     "Bridge providers are placed in AppModule.providers (not here)"
 *   This meant EVERY application using this infrastructure had to manually
 *   add bridge providers, and if they forgot (which was likely since there
 *   was no AppModule in this repo), ALL metrics would be null.
 *
 *   FIX: Bridge providers are now registered INSIDE MetricsModule itself.
 *   MetricsAdapter implements both ICacheMetricsRecorder and IRedisMetricsRecorder
 *   (same interface shape: { increment, timing, gauge }).
 *
 *   The bridges:
 *     CACHE_METRICS_RECORDER → useExisting: MetricsAdapter
 *     REDIS_METRICS_TOKEN    → useExisting: MetricsAdapter
 *
 *   This wires metrics automatically for any app that imports MetricsModule.
 *   No AppModule changes needed.
 */

import { Global, Logger, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { metricsConfig, MetricsConfig } from './metrics.config';
import { MetricsAdapter }               from './metrics.adapter';
import { MetricsHealthIndicator }       from './metrics.health';
import { NoopMetricsAdapter }           from './noop-metrics.adapter';
import { PrometheusMetricsAdapter }     from './prometheus-metrics.adapter';
import { StatsDMetricsAdapter }         from './statsd-metrics.adapter';
import { METRICS_ADAPTER_NAME }         from './metrics.constants';

/**
 * FIX C4: Import the recorder tokens from their canonical locations.
 * These string/symbol tokens are used by CacheMetricsService and
 * IoRedisAdapter to receive a metrics recorder via DI.
 */
import { CACHE_METRICS_RECORDER }       from '../cachemanger/cache/cache.tokens';
import { REDIS_METRICS_TOKEN }          from '../cachemanger/redis/redis.tokens';

@Global()
@Module({
  imports: [ConfigModule.forFeature(metricsConfig)],
  providers: [
    // ── Adapter selection ─────────────────────────────────────────────────
    {
      provide:    MetricsAdapter,
      useFactory: (config: ConfigService): MetricsAdapter => {
        const cfg    = config.get<MetricsConfig>('metrics')!;
        const logger = new Logger('MetricsModule');

        switch (cfg.adapter) {
          case METRICS_ADAPTER_NAME.PROMETHEUS: {
            logger.log('Metrics: using PrometheusMetricsAdapter');
            return new PrometheusMetricsAdapter(config);
          }
          case METRICS_ADAPTER_NAME.STATSD: {
            logger.log('Metrics: using StatsDMetricsAdapter');
            return new StatsDMetricsAdapter(config);
          }
          case METRICS_ADAPTER_NAME.NOOP:
          default: {
            logger.log(
              'Metrics: using NoopMetricsAdapter ' +
              '(set METRICS_ADAPTER=prometheus|statsd for production)',
            );
            return new NoopMetricsAdapter();
          }
        }
      },
      inject: [ConfigService],
    },

    MetricsHealthIndicator,

    /**
     * FIX C4: Bridge providers.
     *
     * MetricsAdapter exposes { increment(metric, value, labels), timing(...), gauge(...) }
     * which satisfies both ICacheMetricsRecorder and IRedisMetricsRecorder interfaces.
     *
     * CacheMetricsService injects CACHE_METRICS_RECORDER:
     *   @Optional() @Inject(CACHE_METRICS_RECORDER) recorder
     *
     * IoRedisAdapter injects REDIS_METRICS_TOKEN:
     *   @Optional() @Inject(REDIS_METRICS_TOKEN) metrics
     *
     * By providing the same MetricsAdapter singleton under both tokens,
     * all modules get real metrics without any AppModule configuration.
     */
    {
      provide:     CACHE_METRICS_RECORDER,
      useExisting: MetricsAdapter,
    },
    {
      provide:     REDIS_METRICS_TOKEN,
      useExisting: MetricsAdapter,
    },
  ],
  exports: [
    MetricsAdapter,
    MetricsHealthIndicator,
    // Export bridge tokens so consuming modules can inject them directly if needed
    CACHE_METRICS_RECORDER,
    REDIS_METRICS_TOKEN,
  ],
})
export class MetricsModule {}
