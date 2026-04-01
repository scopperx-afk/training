
import { Injectable } from '@nestjs/common';
import {
  HealthIndicator,
  HealthIndicatorResult,
  HealthCheckError,
} from '@nestjs/terminus';

import * as fs from 'fs';
import * as path from 'path';
import { DEFAULT_LOG_DIR, DEFAULT_LOG_FILE } from './logger.constants';
import { LoggerMetricsTransport } from './logger.metrics';

// ─── Options ──────────────────────────────────────────────────────────────────

export interface LoggerHealthOptions {
  /** Directory where log files live (default: DEFAULT_LOG_DIR) */
  logDir?: string;
  maxAgeMs?: number;
  minDiskMb?: number;
}

// ─── Indicator ────────────────────────────────────────────────────────────────

@Injectable()
export class LoggerHealthIndicator extends HealthIndicator {
  constructor(
    private readonly metrics?: LoggerMetricsTransport,
  ) {
    super();
  }
  async isHealthy(
    key: string,
    options: LoggerHealthOptions = {},
  ): Promise<HealthIndicatorResult> {
    const logDir    = options.logDir ?? DEFAULT_LOG_DIR;
    const appLog    = path.join(logDir, DEFAULT_LOG_FILE);
    const details: Record<string, unknown> = {};

    // ── Check 1: Log directory exists ─────────────────────────────────────────

    if (!fs.existsSync(logDir)) {
      throw new HealthCheckError(
        'Logger health check failed',
        this.getStatus(key, false, {
          reason: `Log directory "${logDir}" does not exist`,
        }),
      );
    }
    details['logDir'] = 'ok';

    // ── Check 2: app.log is writable ──────────────────────────────────────────

    try {
      fs.accessSync(appLog, fs.constants.W_OK);
      details['appLog'] = 'writable';
    } catch {
      throw new HealthCheckError(
        'Logger health check failed',
        this.getStatus(key, false, {
          reason: `"${appLog}" is not writable`,
        }),
      );
    }

    // ── Check 3: Recent write (staleness guard) ────────────────────────────────

    if (options.maxAgeMs !== undefined) {
      const stat  = fs.statSync(appLog);
      const ageMs = Date.now() - stat.mtimeMs;

      if (ageMs > options.maxAgeMs) {
        throw new HealthCheckError(
          'Logger health check failed',
          this.getStatus(key, false, {
            reason: `app.log not written in ${Math.round(ageMs / 1000)}s (limit: ${Math.round(options.maxAgeMs / 1000)}s)`,
          }),
        );
      }
      details['lastWriteAgeMs'] = Math.round(ageMs);
    }

    // ── Check 4: Available disk space ─────────────────────────────────────────

    if (options.minDiskMb !== undefined) {
      const freeMb = await this.getFreeDiskMb(logDir);
      details['freeDiskMb'] = freeMb;

      if (freeMb !== null && freeMb < options.minDiskMb) {
        throw new HealthCheckError(
          'Logger health check failed',
          this.getStatus(key, false, {
            reason: `Insufficient disk space: ${freeMb} MB free, required ${options.minDiskMb} MB`,
          }),
        );
      }
    }

    // ── Optional: Include metrics counters ────────────────────────────────────

    if (this.metrics) {
      details['counts'] = this.metrics.getLevelCounts();
    }

    return this.getStatus(key, true, details);
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────────

  private getFreeDiskMb(dir: string): Promise<number | null> {
    return new Promise((resolve) => {
      const { execFile } = require('child_process') as typeof import('child_process');
      execFile('df', ['-k', dir], (err, stdout) => {
        if (err) return resolve(null);
        const lines = stdout.trim().split('\n');
        const dataLine = lines[1];
        if (!dataLine) return resolve(null);
        const parts = dataLine.split(/\s+/);
        const availableKb = parseInt(parts[3] ?? '0', 10);
        resolve(isNaN(availableKb) ? null : Math.round(availableKb / 1024));
      });
    });
  }
}
