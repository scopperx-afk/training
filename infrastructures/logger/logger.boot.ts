// ─── Types ────────────────────────────────────────────────────────────────────

export type BootLogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface BootLogger {
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string,  meta?: Record<string, unknown>): void;
  warn(message: string,  meta?: Record<string, unknown>): void;
  error(message: string, error?: unknown, meta?: Record<string, unknown>): void;
  child(context: string): BootLogger;
}

export interface BootLoggerOptions {
  /** Logger context label (default: 'Bootstrap') */
  context?: string;
  /** Pretty ANSI output vs JSON (default: auto from NODE_ENV) */
  prettyPrint?: boolean;
  /** Minimum level to emit (default: 'debug') */
  minLevel?: BootLogLevel;
}

// ─── Internals ────────────────────────────────────────────────────────────────

const PRIORITY: Record<BootLogLevel, number> = {
  debug: 0, info: 1, warn: 2, error: 3,
};

const ANSI: Record<BootLogLevel, string> = {
  debug: '\x1b[36m',  // cyan
  info:  '\x1b[32m',  // green
  warn:  '\x1b[33m',  // yellow
  error: '\x1b[31m',  // red
};
const RESET = '\x1b[0m';
const DIM   = '\x1b[2m';
const BOLD  = '\x1b[1m';

const LABEL: Record<BootLogLevel, string> = {
  debug: ' DBG  ',
  info:  ' INFO ',
  warn:  ' WARN ',
  error: ' ERR  ',
};

function serializeBootError(error: unknown): Record<string, unknown> | undefined {
  if (error === undefined || error === null) return undefined;
  if (error instanceof Error) {
    return { name: error.name, message: error.message, stack: error.stack };
  }
  return { raw: String(error) };
}

// ─── Factory ──────────────────────────────────────────────────────────────────

/**
 * Creates a lightweight logger suitable for use before NestJS bootstraps.
 */
export function createBootLogger(options: BootLoggerOptions = {}): BootLogger {
  const context  = options.context  ?? 'Bootstrap';
  const minLevel = options.minLevel ?? 'debug';
  const pretty   = options.prettyPrint ?? process.env['NODE_ENV'] !== 'production';

  function emit(
    level: BootLogLevel,
    message: string,
    error?: unknown,
    meta?: Record<string, unknown>,
  ): void {
    if (PRIORITY[level] < PRIORITY[minLevel]) return;

    const ts     = new Date().toISOString();
    const target = level === 'error' ? process.stderr : process.stdout;

    if (pretty) {
      const color = ANSI[level];
      const label = `${color}${BOLD}[${LABEL[level]}]${RESET}`;
      const ts_   = `${DIM}${ts}${RESET}`;
      const ctx_  = `${DIM}[${context}]${RESET}`;

      let line = `${ts_} ${label} ${ctx_} ${color}${message}${RESET}`;

      if (error !== undefined) {
        const e = serializeBootError(error);
        if (e?.['stack']) {
          line += `\n${color}${String(e['stack'])}${RESET}`;
        } else if (e?.['message']) {
          line += `  ${DIM}${String(e['message'])}${RESET}`;
        }
      }

      if (meta && Object.keys(meta).length > 0) {
        line += `\n  ${DIM}${JSON.stringify(meta)}${RESET}`;
      }

      target.write(line + '\n');
    } else {
      const entry: Record<string, unknown> = {
        timestamp: ts,
        level,
        context,
        message,
      };

      const serializedError = serializeBootError(error);
      if (serializedError) entry['error'] = serializedError;
      if (meta && Object.keys(meta).length > 0) entry['metadata'] = meta;

      target.write(JSON.stringify(entry) + '\n');
    }
  }

  const logger: BootLogger = {
    debug: (msg, meta)       => emit('debug', msg, undefined, meta),
    info:  (msg, meta)       => emit('info',  msg, undefined, meta),
    warn:  (msg, meta)       => emit('warn',  msg, undefined, meta),
    error: (msg, err, meta)  => emit('error', msg, err, meta),
    child: (childContext)    => createBootLogger({ ...options, context: childContext }),
  };

  return logger;
}
