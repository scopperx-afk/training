import { registerAs } from '@nestjs/config';
import { DB_DEFAULTS } from './prisma.constants';

export interface PrismaConfig {
  databaseUrl:       string;
  pool: {
    max:              number;
    min:              number;
    idleTimeoutMs:    number;
    connectTimeoutMs: number;
  };
  retry: {
    attempts: number;
    delayMs:  number;
  };
  slowQueryMs:       number;
  metricsSize:       number;
  logQueries:        boolean;
  shutdownTimeoutMs: number;
  ssl?: {
    rejectUnauthorized: boolean;
  };
}

const num = (key: string, fallback: number): number =>
  parseInt(process.env[key] ?? String(fallback), 10);

export const prismaConfig = registerAs('prisma', (): PrismaConfig => ({
  databaseUrl: process.env['DATABASE_URL'] ?? '',

  pool: {
    max:              num('DB_POOL_MAX',        DB_DEFAULTS.POOL_MAX),
    min:              num('DB_POOL_MIN',        DB_DEFAULTS.POOL_MIN),
    idleTimeoutMs:    num('DB_IDLE_TIMEOUT',    DB_DEFAULTS.IDLE_TIMEOUT_MS),
    connectTimeoutMs: num('DB_CONNECT_TIMEOUT', DB_DEFAULTS.CONNECT_TIMEOUT_MS),
  },

  retry: {
    attempts: num('DB_RETRY_ATTEMPTS', DB_DEFAULTS.RETRY_ATTEMPTS),
    delayMs:  num('DB_RETRY_DELAY',    DB_DEFAULTS.RETRY_DELAY_MS),
  },

  slowQueryMs:       num('DB_SLOW_QUERY_MS',    DB_DEFAULTS.SLOW_QUERY_MS),
  metricsSize:       num('DB_METRICS_SIZE',      DB_DEFAULTS.METRICS_SIZE),
  logQueries:        process.env['NODE_ENV'] !== 'production'
                       && process.env['DB_LOG_QUERIES'] !== 'false',
  shutdownTimeoutMs: num('DB_SHUTDOWN_TIMEOUT', DB_DEFAULTS.SHUTDOWN_TIMEOUT_MS),

  ...(process.env['DB_SSL'] === 'true' && {
    ssl: {
      rejectUnauthorized: process.env['DB_SSL_REJECT_UNAUTHORIZED'] !== 'false',
    },
  }),
}));
