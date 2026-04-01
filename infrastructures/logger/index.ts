// ─── Module ───────────────────────────────────────────────────────────────────
export { LoggerModule }                  from './logger.module';
export type { LoggerModuleAsyncOptions } from './logger.module';

// ─── Services ────────────────────────────────────────────────────────────────
export { LoggerService }        from './logger.service';
export { LoggerContextService } from './logger.context';

// ─── HTTP layer ───────────────────────────────────────────────────────────────
export { LoggerMiddleware }       from './logger.middleware';
export { LoggingInterceptor }    from './logger.interceptor';
export { LoggerExceptionFilter } from './logger.filter';
export { LoggerWsExceptionFilter } from './logger.ws-filter';

// ─── Decorators ───────────────────────────────────────────────────────────────
export { InjectLogger, LogMethod, createChildLogger } from './logger.decorator';

// ─── Observability ────────────────────────────────────────────────────────────
export { LoggerMetricsTransport }  from './logger.metrics';
export type { LoggerMetricsOptions, MetricsRegistryProvider } from './logger.metrics';

export { LoggerHealthIndicator }  from './logger.health';
export type { LoggerHealthOptions } from './logger.health';

export { LogSampler }             from './logger.sampling';
export type { SamplingOptions, SamplingRates } from './logger.sampling';

// ─── Validation ───────────────────────────────────────────────────────────────
export { validateLoggerOptions }  from './logger.schema';
export type { ValidatedLoggerModuleOptions } from './logger.schema';

// ─── Redaction ────────────────────────────────────────────────────────────────
export {
  redactObject,
  redactMetadata,
  addSensitiveKeyPattern,
  addSensitiveValuePattern,
  REDACTED,
} from './logger.redactor';

// ─── Tracing ─────────────────────────────────────────────────────────────────
export {
  getCurrentTraceContext,
  injectTraceContext,
  hasActiveTrace,
} from './trace.context';
export type { TraceContext } from './trace.context';

// ─── Bootstrap logger (zero-DI, for main.ts) ─────────────────────────────────
export { createBootLogger }     from './logger.boot';
export type { BootLogger, BootLoggerOptions } from './logger.boot';

// ─── Interfaces ───────────────────────────────────────────────────────────────
export type {
  ILoggerService,
  ITransport,
  IRequestContext,
  IAsyncStore,
  ITransportFactory,
  ILogFormatter,
  ILogFilter,
} from './logger.interface';

// ─── Types ────────────────────────────────────────────────────────────────────
export type {
  LogLevel,
  LogEntry,
  LogEnvironment,
  LoggerModuleOptions,
  ConsoleTransportOptions,
  FileTransportOptions,
  TransportOptions,
} from './logger.types';

// ─── Constants ────────────────────────────────────────────────────────────────
export {
  LOGGER_MODULE_OPTIONS,
  LOGGER_INJECT_TOKEN,
  REQUEST_ID_HEADER,
  LOG_LEVEL_PRIORITY,
} from './logger.constants';

// ─── Transports ───────────────────────────────────────────────────────────────
export { ConsoleTransport } from './console.transport';
export { FileTransport }    from './file.transport';
export { HttpTransport }    from './http.transport';
export type { HttpTransportOptions } from './http.transport';
export { SentryTransport }  from './sentry.transport';
export type { SentryTransportOptions } from './sentry.transport';

// ─── Utils (for custom transports and testing) ────────────────────────────────
export {
  generateRequestId,
  serializeError,
  sanitizeMetadata,
  formatAsJson,
  formatAsPretty,
  isLevelEnabled,
  getCurrentTimestamp,
  safeStringify,
} from './logger.utils';
