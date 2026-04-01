

export abstract class RedisError extends Error {
  abstract readonly retryable: boolean;
  abstract readonly fatal:     boolean;
  constructor(message: string, public readonly cause?: unknown) {
    super(message);
    this.name = this.constructor.name;
  }
}

export class RedisConnectionError extends RedisError {
  readonly retryable = true;
  readonly fatal     = false;
  constructor(public readonly host: string, public readonly port: number, cause?: unknown) {
    super(`[RedisModule] Failed to connect to ${host}:${port}.`, cause);
  }
}

export class RedisMaxRetriesError extends RedisError {
  readonly retryable = false;
  readonly fatal     = true;
  constructor(public readonly attempts: number, cause?: unknown) {
    super(`[RedisModule] Connection failed after ${attempts} attempts. Degrading to safe-mode.`, cause);
  }
}

export class RedisAuthError extends RedisError {
  readonly retryable = false;
  readonly fatal     = true;
  constructor(cause?: unknown) {
    super(`[RedisModule] Redis AUTH failed. Check the 'password' field in RedisModuleOptions.`, cause);
  }
}

export class RedisCommandError extends RedisError {
  readonly retryable = true;
  readonly fatal     = false;
  constructor(public readonly command: string, cause?: unknown) {
    super(`[RedisModule] Command "${command}" failed: ${String(cause)}`, cause);
  }
}

export class RedisCommandTimeoutError extends RedisError {
  readonly retryable = true;
  readonly fatal     = false;
  constructor(public readonly command: string, public readonly timeoutMs: number) {
    super(`[RedisModule] Command "${command}" timed out after ${timeoutMs}ms.`);
  }
}

export class RedisSerializationError extends RedisError {
  readonly retryable = false;
  readonly fatal     = false;
  constructor(public readonly key: string, cause?: unknown) {
    super(`[RedisModule] Failed to serialize value for key "${key}": ${String(cause)}`, cause);
  }
}

export class RedisDeserializationError extends RedisError {
  readonly retryable = false;
  readonly fatal     = false;
  constructor(public readonly key: string, cause?: unknown) {
    super(`[RedisModule] Failed to deserialize value for key "${key}": ${String(cause)}`, cause);
  }
}

export class RedisPubSubError extends RedisError {
  readonly retryable = true;
  readonly fatal     = false;
  constructor(
    public readonly operation: 'publish' | 'subscribe' | 'unsubscribe',
    public readonly channel:   string,
    cause?: unknown,
  ) {
    super(`[RedisModule] Pub/Sub ${operation} failed on channel "${channel}": ${String(cause)}`, cause);
  }
}

export class RedisConfigurationError extends RedisError {
  readonly retryable = false;
  readonly fatal     = true;
  constructor(field: string, reason: string) {
    super(`[RedisModule] Invalid configuration: "${field}" — ${reason}.`);
  }
}

export function isRedisError(e: unknown): e is RedisError          { return e instanceof RedisError; }
export function isRetryableRedisError(e: unknown): boolean         { return isRedisError(e) && e.retryable; }
export function isFatalRedisError(e: unknown): boolean             { return isRedisError(e) && e.fatal; }
