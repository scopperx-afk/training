import { LogEntry, LogLevel, TransportOptions } from './logger.types';

export interface ITransport {
  readonly name: string;
  readonly options: TransportOptions;
  write(entry: LogEntry): void | Promise<void>;
  close?(): void | Promise<void>;
}

export interface ILoggerService {
  setContext(context: string): void;
  info(message: string, metadata?: Record<string, unknown>): void;
  warn(message: string, metadata?: Record<string, unknown>): void;
  error(message: string, error?: unknown, metadata?: Record<string, unknown>): void;
  debug(message: string, metadata?: Record<string, unknown>): void;
  audit(message: string, metadata?: Record<string, unknown>): void;
  child(context: string): ILoggerService;
}

/**
 * Request context store shape.
 * Populated by LoggerMiddleware, consumed by LoggerService.
 */
export interface IRequestContext {
  requestId: string;
  method?: string;
  url?: string;
  userAgent?: string;
  ip?: string;
  startTime?: number;
}

/**
 * Async local storage store type.
 */
export interface IAsyncStore {
  requestContext?: IRequestContext;
}

/**
 * Transport factory interface for DI / extensibility.
 */
export interface ITransportFactory {
  create(options?: TransportOptions): ITransport;
}

/**
 * Log formatter interface — separates format logic from transport.
 */
export interface ILogFormatter {
  format(entry: LogEntry): string;
}

/**
 * Optional log filter — allows suppressing logs per transport.
 */
export interface ILogFilter {
  shouldLog(entry: LogEntry, level: LogLevel): boolean;
}
