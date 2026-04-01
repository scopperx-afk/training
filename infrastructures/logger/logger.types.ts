import { RequestMethod } from '@nestjs/common';

export type LogLevel = 'info' | 'warn' | 'error' | 'debug' | 'audit';

export type LogEnvironment = 'development' | 'production' | 'test';

export interface LogEntry {
  level: LogLevel;
  message: string;
  timestamp: string;
  context?: string;
  requestId?: string;
  metadata?: Record<string, unknown>;
  stack?: string;
  durationMs?: number;
  httpMethod?: string;
  url?: string;
  statusCode?: number;
}

export interface TransportOptions {
  level?: LogLevel;
  silent?: boolean;
}

export interface ConsoleTransportOptions extends TransportOptions {
  prettyPrint?: boolean;
  colorize?: boolean;
}

export interface FileTransportOptions extends TransportOptions {
  filename: string;
  dirname?: string;
  maxSize?: string;
  maxFiles?: number;
  zippedArchive?: boolean;
}

export interface MiddlewareExcludeRoute {
  path: string;
  method: RequestMethod;
}

export interface LoggerModuleOptions {
  environment?: LogEnvironment;
  consoleTransport?: ConsoleTransportOptions;
  fileTransport?: FileTransportOptions;
  globalContext?: string;
  silent?: boolean;
  excludeMiddlewarePaths?: MiddlewareExcludeRoute[];
}
