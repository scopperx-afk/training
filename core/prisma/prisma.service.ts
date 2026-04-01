// src/infrastructure/prisma/prisma.service.ts
import {
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaClient, Prisma } from '@prisma/client';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaConfig } from './prisma.config';
import { DB_DEFAULTS } from './prisma.constants';

// ─── 
// Public types ────────────────────────────────────────────────────────────

export type PrismaHealthStatus = 'healthy' | 'degraded' | 'unhealthy';

export interface PrismaHealthResult {
  status:      PrismaHealthStatus;
  latencyMs:   number;
  pool:        PoolSnapshot;
  error?:      string;
}

export interface PoolSnapshot {
  total:   number;
  active:  number;
  idle:    number;
  waiting: number;
}

export interface SlowQueryRecord {
  model:     string;
  operation: string;
  durationMs: number;
  timestamp: Date;
}

// ─── Service ─────────────────────────────────────────────────────────────────

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PrismaService.name);

  // pg pool lives alongside Prisma; it is the actual connection holder
  private readonly pool: Pool;

  // Slow-query ring buffer — bounded, no unbounded growth
  private readonly slowQueries: SlowQueryRecord[] = [];
  private readonly metricsSize: number;

  // Lifecycle flags
  private connected      = false;
  private shuttingDown   = false;

  constructor(private readonly config: ConfigService) {
    const cfg = config.get<PrismaConfig>('prisma')!;

    if (!cfg.databaseUrl) {
      throw new Error('DATABASE_URL must be set before PrismaService initialises');
    }

    const pool = new Pool({
      connectionString:         cfg.databaseUrl,
      max:                      cfg.pool.max,
      min:                      cfg.pool.min,
      idleTimeoutMillis:        cfg.pool.idleTimeoutMs,
      connectionTimeoutMillis:  cfg.pool.connectTimeoutMs,
      allowExitOnIdle:          false,
      ...(cfg.ssl ? { ssl: cfg.ssl } : {}),
    });

    super({
      adapter:      new PrismaPg(pool),
      log:          PrismaService.buildLogLevels(cfg),
      errorFormat:  cfg.logQueries ? 'colorless' : 'minimal',
    });

    this.pool        = pool;
    this.metricsSize = cfg.metricsSize ?? DB_DEFAULTS.METRICS_SIZE;

    this.attachPoolMonitor();
    this.attachQueryMonitor(cfg);
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────────

  async onModuleInit(): Promise<void> {
    const cfg      = this.config.get<PrismaConfig>('prisma')!;
    const attempts = cfg.retry.attempts;
    const delayMs  = cfg.retry.delayMs;

    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        // With Prisma 7 driver-adapters $connect() is a no-op.
        // A SELECT 1 is the only reliable probe.
        await this.$queryRaw`SELECT 1`;
        this.connected = true;
        this.logger.log(
          `Database connected (pool max=${cfg.pool.max}, attempt=${attempt})`,
        );
        return;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.warn(
          `DB connection attempt ${attempt}/${attempts} failed — ${msg}`,
        );

        if (attempt === attempts) {
          this.logger.error('Exhausted all DB connection attempts. Aborting.');
          // Bubble up so NestJS bootstrap fails fast and clearly.
          throw err;
        }

        const wait = delayMs * attempt;          // linear back-off
        this.logger.log(`Retrying in ${wait}ms…`);
        await PrismaService.sleep(wait);
      }
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.shuttingDown) return;
    this.shuttingDown = true;
    this.connected    = false;

    const timeoutMs = this.config.get<PrismaConfig>('prisma')!.shutdownTimeoutMs;
    this.logger.log('Graceful DB shutdown starting…');

    const shutdown = Promise.all([
      this.$disconnect().catch(() => undefined),
      this.pool.end().catch(() => undefined),
    ]);

    try {
      await Promise.race([
        shutdown,
        PrismaService.sleep(timeoutMs).then(() => {
          throw new Error(`Shutdown timed out after ${timeoutMs}ms`);
        }),
      ]);
      this.logger.log('Database disconnected cleanly');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Shutdown warning: ${msg}`);
    }
  }

  // ── Health ─────────────────────────────────────────────────────────────────

  /**
   * Full health probe: does a live SELECT 1 and inspects pool counters.
   * Safe to call from health endpoints.
   */
  async healthCheck(): Promise<PrismaHealthResult> {
    if (this.shuttingDown) {
      return this.buildHealth('unhealthy', -1, 'Service is shutting down');
    }

    const t0 = Date.now();
    try {
      await this.$queryRaw`SELECT 1`;
      const latencyMs = Date.now() - t0;
      return this.buildHealth(this.resolveStatus(latencyMs), latencyMs);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`Health probe failed: ${msg}`);
      return this.buildHealth('unhealthy', Date.now() - t0, msg);
    }
  }

  /** Fast synchronous check — does NOT hit the database. */
  isReady(): boolean {
    return this.connected && !this.shuttingDown;
  }

  poolSnapshot(): PoolSnapshot {
    return {
      total:   this.pool.totalCount,
      active:  this.pool.totalCount - this.pool.idleCount,
      idle:    this.pool.idleCount,
      waiting: this.pool.waitingCount,
    };
  }

  // ── Slow-query metrics ─────────────────────────────────────────────────────

  getSlowQueries(): Readonly<SlowQueryRecord[]> {
    return this.slowQueries;
  }

  clearSlowQueries(): void {
    this.slowQueries.length = 0;
  }

  // ── Transaction helper ─────────────────────────────────────────────────────
  //
  // Domain services should inject PrismaTransactionService for ergonomic
  // usage. This thin wrapper on $transaction is left here so PrismaService
  // itself remains a valid entry-point for simple cases.

  async runInTransaction<T>(
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
    opts?: {
      maxWait?:       number;
      timeout?:       number;
      isolationLevel?: Prisma.TransactionIsolationLevel;
    },
  ): Promise<T> {
    return this.$transaction(fn, {
      maxWait:        opts?.maxWait        ?? 5_000,
      timeout:        opts?.timeout        ?? 10_000,
      isolationLevel: opts?.isolationLevel,
    });
  }

  // ── Private helpers ────────────────────────────────────────────────────────

  private static buildLogLevels(cfg: PrismaConfig): Prisma.LogDefinition[] {
    const base: Prisma.LogDefinition[] = [
      { level: 'error', emit: 'event' },
      { level: 'warn',  emit: 'event' },
    ];

    if (cfg.logQueries) {
      base.push({ level: 'query', emit: 'event' });
    }

    return base;
  }

  private attachPoolMonitor(): void {
    this.pool.on('error', (err) => {
      this.logger.error(`Unexpected pg-pool error: ${err.message}`);
    });

    // 'connect' fires once per new physical connection — useful at trace level only
    this.pool.on('connect', () => {
      this.logger.debug('pg pool: new connection opened');
    });
  }

  private attachQueryMonitor(cfg: PrismaConfig): void {
    // Error events from Prisma layer
    (this.$on as (event: 'error', cb: (e: Prisma.LogEvent) => void) => void)(
      'error',
      (e) => this.logger.error(`Prisma error: ${e.message}`),
    );

    (this.$on as (event: 'warn', cb: (e: Prisma.LogEvent) => void) => void)(
      'warn',
      (e) => this.logger.warn(`Prisma warning: ${e.message}`),
    );

    if (!cfg.logQueries) return;

    (this.$on as (event: 'query', cb: (e: Prisma.QueryEvent) => void) => void)(
      'query',
      (e) => {
        const durationMs = Number(e.duration);

        if (durationMs >= cfg.slowQueryMs) {
          this.logger.warn(
            `Slow query (${durationMs}ms): ${e.query.slice(0, 200)}`,
          );
          this.pushSlowQuery({
            // $on('query') does not carry model/operation; store the raw SQL.
            model:     'raw',
            operation: e.query.slice(0, 80),
            durationMs,
            timestamp: new Date(),
          });
        } else {
          this.logger.debug(`Query (${durationMs}ms): ${e.query.slice(0, 120)}`);
        }
      },
    );
  }

  private pushSlowQuery(record: SlowQueryRecord): void {
    if (this.slowQueries.length >= this.metricsSize) {
      this.slowQueries.shift();
    }
    this.slowQueries.push(record);
  }

  private resolveStatus(latencyMs: number): PrismaHealthStatus {
    const cfg  = this.config.get<PrismaConfig>('prisma')!;
    const snap = this.poolSnapshot();
    const util = snap.total > 0 ? snap.active / snap.total : 0;

    if (latencyMs >= DB_DEFAULTS.HEALTH_CRIT_MS || util >= DB_DEFAULTS.POOL_CRIT_UTIL) {
      return 'unhealthy';
    }
    if (latencyMs >= DB_DEFAULTS.HEALTH_WARN_MS || util >= DB_DEFAULTS.POOL_WARN_UTIL) {
      return 'degraded';
    }
    return 'healthy';
  }

  private buildHealth(
    status:    PrismaHealthStatus,
    latencyMs: number,
    error?:    string,
  ): PrismaHealthResult {
    return { status, latencyMs, pool: this.poolSnapshot(), ...(error ? { error } : {}) };
  }

  private static sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
