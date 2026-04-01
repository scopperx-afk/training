import { LogLevel } from './logger.types';

export const LOGGER_MODULE_OPTIONS = Symbol('LOGGER_MODULE_OPTIONS');
export const LOGGER_CONTEXT_KEY = 'LOGGER_CONTEXT';
export const REQUEST_ID_HEADER = 'x-request-id';
export const REQUEST_ID_METADATA_KEY = 'requestId';
export const LOGGER_INJECT_TOKEN = 'APP_LOGGER';

/** Numeric priority — lower = more verbose */
export const LOG_LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  audit: 2,
  warn: 3,
  error: 4,
};

export const LOG_LEVEL_COLORS: Record<LogLevel, string> = {
  debug: '\x1b[36m',   // Cyan
  info:  '\x1b[32m',   // Green
  audit: '\x1b[35m',   // Magenta
  warn:  '\x1b[33m',   // Yellow
  error: '\x1b[31m',   // Red
};

export const RESET_COLOR = '\x1b[0m';
export const DIM_COLOR   = '\x1b[2m';
export const BOLD_COLOR  = '\x1b[1m';

export const DEFAULT_LOG_DIR  = 'logs';
export const DEFAULT_LOG_FILE = 'app.log';
export const DEFAULT_ERROR_LOG_FILE = 'error.log';

export const MAX_LOG_FILE_SIZE = '20m';
export const MAX_LOG_FILES     = 14;           // 14 days of rotation
export const LOG_DATE_PATTERN  = 'YYYY-MM-DD';

export const ASYNC_STORAGE_KEY = '__LOGGER_ASYNC_STORE__';
