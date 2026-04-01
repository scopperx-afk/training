import { Injectable, Inject, Optional } from '@nestjs/common';
import { ILoggerService, ITransport, IAsyncStore } from './logger.interface';
import { LogEntry, LogLevel, LoggerModuleOptions } from './logger.types';
import { LOGGER_MODULE_OPTIONS } from './logger.constants';
import {
  getCurrentTimestamp,
  serializeError,
} from './logger.utils';
import { redactMetadata }         from './logger.redactor';
import { validateLoggerOptions }  from './logger.schema';
import { injectTraceContext }     from './trace.context';
import { LoggerContextService }   from './logger.context';
import { ConsoleTransport }       from './console.transport';
import { FileTransport }          from './file.transport';

@Injectable()
export class LoggerService implements ILoggerService {
  private context?: string;
  private readonly transports: ITransport[] = [];
  private readonly env: string;
  private readonly validatedOptions: LoggerModuleOptions;

  constructor(
    @Optional()
    @Inject(LOGGER_MODULE_OPTIONS)
    private readonly moduleOptions: LoggerModuleOptions = {},
    private readonly contextService: LoggerContextService,
  ) {
    this.validatedOptions = validateLoggerOptions(moduleOptions) as LoggerModuleOptions;

    this.env     = this.validatedOptions.environment ?? process.env['NODE_ENV'] ?? 'development';
    this.context = this.validatedOptions.globalContext;

    this.initTransports();
  }

  // ─── ILoggerService ──────────────────────────────────────────────────────────

  setContext(context: string): void {
    this.context = context;
  }

  info(message: string, metadata?: Record<string, unknown>): void {
    this.log('info', message, undefined, metadata);
  }

  warn(message: string, metadata?: Record<string, unknown>): void {
    this.log('warn', message, undefined, metadata);
  }

  error(message: string, error?: unknown, metadata?: Record<string, unknown>): void {
    this.log('error', message, error, metadata);
  }

  debug(message: string, metadata?: Record<string, unknown>): void {
    this.log('debug', message, undefined, metadata);
  }

  audit(message: string, metadata?: Record<string, unknown>): void {
    this.log('audit', message, undefined, metadata);
  }

  child(context: string): ILoggerService {
    const child = Object.create(this) as LoggerService;
    child.context = context;
    return child;
  }

  // ─── Async Context ────────────────────────────────────────────────────────────

  runWithContext<T>(store: IAsyncStore, callback: () => T): T {
    return this.contextService.run(store, callback);
  }

  getRequestContext(): IAsyncStore | undefined {
    return this.contextService.getStore();
  }

  // ─── Transport Management ─────────────────────────────────────────────────────

  addTransport(transport: ITransport): void {
    this.transports.push(transport);
  }

  async shutdown(): Promise<void> {
    await Promise.all(
      this.transports
        .filter((t): t is ITransport & Required<Pick<ITransport, 'close'>> =>
          typeof t.close === 'function',
        )
        .map((t) => t.close()),
    );
  }

  // ─── Core Log Dispatcher ──────────────────────────────────────────────────────

  private log(
    level: LogLevel,
    message: string,
    error?: unknown,
    metadata?: Record<string, unknown>,
  ): void {
    if (this.validatedOptions.silent) return;

    const requestContext = this.contextService.getRequestContext();

    const baseMeta: Record<string, unknown> = redactMetadata(metadata) ?? {};
    injectTraceContext(baseMeta);
    const finalMeta = Object.keys(baseMeta).length > 0 ? baseMeta : undefined;

    const entry: LogEntry = {
      level,
      message,
      timestamp: getCurrentTimestamp(),
      context:   this.context,
      requestId: requestContext?.requestId,
      metadata:  finalMeta,
    };

    if (error !== undefined) {
      const serialized = serializeError(error);
      entry.stack    = serialized.stack;
      entry.metadata = {
        ...(entry.metadata ?? {}),
        error: {
          name:    serialized.name,
          message: serialized.message,
          ...this.pickExtraErrorFields(serialized),
        },
      };
    }

    for (const transport of this.transports) {
      try {
        transport.write(entry);
      } catch (transportError) {
        process.stderr.write(
          `[LoggerService] Transport "${transport.name}" failed: ${String(transportError)}\n`,
        );
      }
    }
  }

  // ─── Transport Initialization ─────────────────────────────────────────────────

  private initTransports(): void {
    const isDev = this.env === 'development' || this.env === 'test';

    const consoleOpts = this.validatedOptions.consoleTransport ?? {};
    this.transports.push(
      new ConsoleTransport({
        prettyPrint: isDev,
        colorize:    isDev,
        level:       isDev ? 'debug' : 'info',
        ...consoleOpts,
      }),
    );

    if (!isDev || this.validatedOptions.fileTransport) {
      const fileOpts = this.validatedOptions.fileTransport;

      if (fileOpts) {
        if (!fileOpts.filename) {
          process.stderr.write(
            '[LoggerService] fileTransport.filename is required — FileTransport skipped.\n',
          );
        } else {
          this.transports.push(new FileTransport(fileOpts));
        }
      } else if (this.env === 'production') {
        this.transports.push(
          new FileTransport({ filename: 'app.log', level: 'info' }),
        );
      }
    }
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────────

  private pickExtraErrorFields(
    serialized: Record<string, unknown>,
  ): Record<string, unknown> {
    const skip = new Set(['name', 'message', 'stack']);
    const extra: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(serialized)) {
      if (!skip.has(k)) extra[k] = v;
    }
    return extra;
  }
}
