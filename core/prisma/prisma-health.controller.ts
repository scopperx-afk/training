// src/infrastructure/prisma/prisma-health.controller.ts
import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { PrismaService, PrismaHealthStatus } from './prisma.service';


// ─── Response shapes ──────────────────────────────────────────────────────────

interface HealthResponse {
  status:     PrismaHealthStatus;
  ready:      boolean;
  latencyMs:  number;
  pool:       { total: number; active: number; idle: number; waiting: number };
  timestamp:  string;
  error?:     string;
}

interface PingResponse {
  status:     'ok' | 'error';
  latencyMs:  number;
  timestamp:  string;
  error?:     string;
}

interface SlowQueryResponse {
  timestamp:  string;
  total:      number;
  queries: {
    model:      string;
    operation:  string;
    durationMs: number;
    timestamp:  string;
  }[];
}

// ─── Controller ───────────────────────────────────────────────────────────────

@ApiTags('Health – Database')
@Controller('health/database')
export class PrismaHealthController {
  private readonly logger = new Logger(PrismaHealthController.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Full health probe — runs a live SELECT 1.
   * Returns 200 when healthy/degraded, 503 when unhealthy.
   */
  @Get()
  @ApiOperation({ summary: 'Database health check' })
  @ApiResponse({ status: 200, description: 'Database is healthy or degraded' })
  @ApiResponse({ status: 503, description: 'Database is unhealthy' })
  async health(@Res() res: Response): Promise<void> {
    const result = await this.prisma.healthCheck();

    const body: HealthResponse = {
      status:    result.status,
      ready:     this.prisma.isReady(),
      latencyMs: result.latencyMs,
      pool:      result.pool,
      timestamp: new Date().toISOString(),
      ...(result.error ? { error: result.error } : {}),
    };

    const httpStatus =
      result.status === 'unhealthy'
        ? HttpStatus.SERVICE_UNAVAILABLE   // 503
        : HttpStatus.OK;                   // 200 — healthy and degraded both return 200
                                           // (degraded = functioning but under pressure)

    if (result.status !== 'healthy') {
      this.logger.warn(`Health check returned "${result.status}"`);
    }

    res.status(httpStatus).json(body);
  }

  /**
   * Readiness probe — synchronous, no DB round-trip.
   * Used by Kubernetes readinessProbe.
   * Returns 200 when ready, 503 when not.
   */
  @Get('ready')
  @ApiOperation({ summary: 'Readiness probe (no DB round-trip)' })
  @ApiResponse({ status: 200, description: 'Service is ready' })
  @ApiResponse({ status: 503, description: 'Service is not ready' })
  async ready(@Res() res: Response): Promise<void> {
    const ready = this.prisma.isReady();

    res.status(ready ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE).json({
      ready,
      timestamp: new Date().toISOString(),
    });
  }

  /**
   * Lightweight ping — does a SELECT 1, returns latency.
   * Always returns 200 so load-balancers that parse body can decide.
   * If you need a strict pass/fail, use GET /health/database instead.
   */
  @Get('ping')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Lightweight database ping' })
  async ping(): Promise<PingResponse> {
    const t0 = Date.now();

    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return {
        status:    'ok',
        latencyMs: Date.now() - t0,
        timestamp: new Date().toISOString(),
      };
    } catch (err: unknown) {
      const error = err instanceof Error ? err.message : 'Unknown error';
      this.logger.warn(`Ping failed: ${error}`);
      return {
        status:    'error',
        latencyMs: Date.now() - t0,
        timestamp: new Date().toISOString(),
        error,
      };
    }
  }

  /**
   * Pool snapshot — no DB round-trip.
   */
  @Get('pool')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Connection pool statistics' })
  poolStats() {
    const pool = this.prisma.poolSnapshot();
    const util = pool.total > 0 ? pool.active / pool.total : 0;

    return {
      timestamp:   new Date().toISOString(),
      pool,
      utilization: `${Math.round(util * 100)}%`,
      pressure:    util >= 0.95 ? 'critical' : util >= 0.80 ? 'elevated' : 'normal',
    };
  }

  /**
   * Slow-query ring buffer.
   * Only populated when DB_LOG_QUERIES=true (non-production by default).
   */
  @Get('metrics/slow-queries')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Slow query metrics (dev/staging only)' })
  slowQueries(): SlowQueryResponse {
    const queries = this.prisma.getSlowQueries();

    return {
      timestamp: new Date().toISOString(),
      total:     queries.length,
      queries:   queries.map((q) => ({
        model:      q.model,
        operation:  q.operation,
        durationMs: q.durationMs,
        timestamp:  q.timestamp.toISOString(),
      })),
    };
  }
}
