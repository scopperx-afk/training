import { Injectable, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { QueueService } from './queue.service';
import { IBaseJob }     from './queue.interface';

// ─── Schedule record ──────────────────────────────────────────────────────────

interface ScheduleRecord {
  name:        string;
  type:        'cron' | 'interval' | 'once';
  expression:  string | number | Date;
  jobFactory:  () => IBaseJob<unknown> | Promise<IBaseJob<unknown>>;
  paused:      boolean;
  lastRunAt?:  string;
  nextRunAt?:  string;
  runCount:    number;
  timer?:      ReturnType<typeof setInterval> | ReturnType<typeof setTimeout>;
}

// ─── Scheduler ────────────────────────────────────────────────────────────────

@Injectable()
export class QueueScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly schedules = new Map<string, ScheduleRecord>();

  constructor(private readonly queueService: QueueService) {}

  onApplicationBootstrap(): void {
    // All schedules registered before bootstrap start automatically
    for (const record of this.schedules.values()) {
      if (!record.paused && !record.timer) {
        this.startTimer(record);
      }
    }
  }

  onApplicationShutdown(): void {
    for (const record of this.schedules.values()) {
      this.stopTimer(record);
    }
    this.schedules.clear();
  }

  // ─── Registration ─────────────────────────────────────────────────────────

  every(
    cronExpression: string,
    name:           string,
    jobFactory:     () => IBaseJob<unknown> | Promise<IBaseJob<unknown>>,
  ): this {
    this.assertUnique(name);

    const record: ScheduleRecord = {
      name,
      type:        'cron',
      expression:  cronExpression,
      jobFactory,
      paused:      false,
      runCount:    0,
    };

    this.schedules.set(name, record);
    return this;
  }

  /**
   * Schedule a job to run every N milliseconds.
   *
   * Example:
   *   scheduler.interval(60_000, 'heartbeat', () => new HeartbeatJob())
   */
  interval(
    ms:         number,
    name:       string,
    jobFactory: () => IBaseJob<unknown> | Promise<IBaseJob<unknown>>,
  ): this {
    this.assertUnique(name);

    const record: ScheduleRecord = {
      name,
      type:       'interval',
      expression: ms,
      jobFactory,
      paused:     false,
      runCount:   0,
    };

    this.schedules.set(name, record);
    return this;
  }

  /**
   * Schedule a job to run once at a specific date/time.
   *
   * Example:
   *   scheduler.at(new Date('2026-01-01T00:00:00Z'), 'new-year', () => new NewYearJob())
   */
  at(
    when:       Date,
    name:       string,
    jobFactory: () => IBaseJob<unknown> | Promise<IBaseJob<unknown>>,
  ): this {
    this.assertUnique(name);

    const record: ScheduleRecord = {
      name,
      type:       'once',
      expression: when,
      jobFactory,
      paused:     false,
      runCount:   0,
    };

    this.schedules.set(name, record);
    return this;
  }

  // ─── Control ──────────────────────────────────────────────────────────────

  pauseSchedule(name: string): void {
    const record = this.schedules.get(name);
    if (!record) return;
    record.paused = true;
    this.stopTimer(record);
  }

  resumeSchedule(name: string): void {
    const record = this.schedules.get(name);
    if (!record || !record.paused) return;
    record.paused = false;
    this.startTimer(record);
  }

  removeSchedule(name: string): void {
    const record = this.schedules.get(name);
    if (record) this.stopTimer(record);
    this.schedules.delete(name);
  }

  // ─── Diagnostics ──────────────────────────────────────────────────────────

  listSchedules(): Array<{
    name:       string;
    type:       string;
    expression: string | number | Date;
    paused:     boolean;
    runCount:   number;
    lastRunAt?: string;
    nextRunAt?: string;
  }> {
    return [...this.schedules.values()].map((r) => ({
      name:       r.name,
      type:       r.type,
      expression: r.expression,
      paused:     r.paused,
      runCount:   r.runCount,
      lastRunAt:  r.lastRunAt,
      nextRunAt:  r.nextRunAt,
    }));
  }

  // ─── Timer management ─────────────────────────────────────────────────────

  private startTimer(record: ScheduleRecord): void {
    if (record.type === 'interval') {
      record.timer = setInterval(
        () => void this.runSchedule(record),
        record.expression as number,
      );
      (record.timer as NodeJS.Timeout).unref?.();
    } else if (record.type === 'once') {
      const when    = record.expression as Date;
      const delayMs = Math.max(0, when.getTime() - Date.now());
      record.timer  = setTimeout(() => void this.runSchedule(record), delayMs);
      (record.timer as NodeJS.Timeout).unref?.();
      record.nextRunAt = when.toISOString();
    } else {
      // Cron — schedule first tick using cron-parser if available
      this.scheduleCronTick(record);
    }
  }

  private stopTimer(record: ScheduleRecord): void {
    if (record.timer) {
      clearInterval(record.timer as ReturnType<typeof setInterval>);
      clearTimeout(record.timer as ReturnType<typeof setTimeout>);
      record.timer = undefined;
    }
  }

  private scheduleCronTick(record: ScheduleRecord): void {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const parser = require('cron-parser') as {
        parseExpression(expr: string): { next(): { toDate(): Date } };
      };
      const next    = parser.parseExpression(record.expression as string).next().toDate();
      const delayMs = Math.max(0, next.getTime() - Date.now());

      record.nextRunAt = next.toISOString();
      record.timer     = setTimeout(async () => {
        await this.runSchedule(record);
        // Reschedule for next cron tick
        if (!record.paused) this.scheduleCronTick(record);
      }, delayMs);

      (record.timer as NodeJS.Timeout).unref?.();
    } catch {
      process.stderr.write(
        `[QueueScheduler] cron-parser not available. ` +
        `Install it: npm install cron-parser. Schedule "${record.name}" not started.\n`,
      );
    }
  }

  private async runSchedule(record: ScheduleRecord): Promise<void> {
    if (record.paused) return;
    try {
      const job = await record.jobFactory();
      await this.queueService.add(job);
      record.runCount += 1;
      record.lastRunAt = new Date().toISOString();
    } catch (err) {
      process.stderr.write(`[QueueScheduler] Schedule "${record.name}" failed: ${String(err)}\n`);
    }
  }

  private assertUnique(name: string): void {
    if (this.schedules.has(name)) {
      throw new Error(
        `[QueueScheduler] A schedule named "${name}" is already registered. ` +
        `Use removeSchedule("${name}") first if you want to replace it.`,
      );
    }
  }
}
