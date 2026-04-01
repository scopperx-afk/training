export const PRISMA_MODULE_OPTIONS = Symbol('PRISMA_MODULE_OPTIONS');

export const DB_DEFAULTS = {
  POOL_MAX:              20,
  POOL_MIN:              2,
  IDLE_TIMEOUT_MS:       30_000,
  CONNECT_TIMEOUT_MS:    10_000,
  RETRY_ATTEMPTS:        5,
  RETRY_DELAY_MS:        2_000,
  SLOW_QUERY_MS:         1_000,
  METRICS_SIZE:          100,
  SHUTDOWN_TIMEOUT_MS:   5_000,
  HEALTH_WARN_MS:        500,
  HEALTH_CRIT_MS:        3_000,
  POOL_WARN_UTIL:        0.80,
  POOL_CRIT_UTIL:        0.95,
} as const;
