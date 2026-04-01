import { LogEntry, LogLevel } from './logger.types';
import { ITransport } from './logger.interface';
import { ConsoleTransportOptions } from './logger.types';
import { isLevelEnabled, formatAsJson, formatAsPretty } from './logger.utils';

// ─── ANSI strip utility ───────────────────────────────────────────────────────

const ANSI_PATTERN =
  // eslint-disable-next-line no-control-regex
  /[\u001B\u009B][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><~]/g;

function stripAnsi(str: string): string {
  return str.replace(ANSI_PATTERN, '');
}

// ─── Transport ────────────────────────────────────────────────────────────────

export class ConsoleTransport implements ITransport {
  readonly name = 'ConsoleTransport';
  readonly options: ConsoleTransportOptions;

  private readonly minLevel:   LogLevel;
  private readonly prettyPrint: boolean;

  private readonly colorize: boolean;

  constructor(options: ConsoleTransportOptions = {}) {
    this.options    = options;
    this.minLevel   = options.level       ?? 'debug';
    this.prettyPrint = options.prettyPrint ?? false;
    // L-M3 FIX: default to true (preserve backward compat) unless explicitly false
    this.colorize   = options.colorize    !== false;
  }

  write(entry: LogEntry): void {
    if (this.options.silent) return;
    if (!isLevelEnabled(entry.level, this.minLevel)) return;

    let line: string;

    if (this.prettyPrint) {
      const prettyLine = formatAsPretty(entry);
      line = this.colorize ? prettyLine : stripAnsi(prettyLine);
    } else {
      line = formatAsJson(entry);
    }

    if (entry.level === 'error') {
      process.stderr.write(line + '\n');
    } else {
      process.stdout.write(line + '\n');
    }
  }
}
