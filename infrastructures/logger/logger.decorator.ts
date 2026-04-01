import { Inject } from '@nestjs/common';
import { LoggerService } from './logger.service';

export function InjectLogger(context?: string): ParameterDecorator {
  return (
    target: object,
    _propertyKey: string | symbol | undefined,
    parameterIndex: number,
  ) => {
    // Resolve context: explicit arg → falls back to the class name.
    // `target` in a constructor parameter decorator IS the class constructor.
    const resolvedContext =
      context ??
      (typeof target === 'function' ? target.name : target.constructor?.name ?? 'App');

    Reflect.defineMetadata(
      `logger:context:${parameterIndex}`,
      resolvedContext,
      target,
    );

    // Delegate token resolution to NestJS's standard @Inject.
    Inject(LoggerService)(target, _propertyKey as string, parameterIndex);
  };
}

// ─── Child logger factory (for use inside constructors) ───────────────────────

export function createChildLogger(
  logger: LoggerService,
  context: string,
): LoggerService {
  return logger.child(context) as LoggerService;
}

// ─── @LogMethod ───────────────────────────────────────────────────────────────

export function LogMethod(
  level: 'info' | 'debug' | 'audit' = 'debug',
): MethodDecorator {
  return (
    _target: object,
    propertyKey: string | symbol,
    descriptor: PropertyDescriptor,
  ): PropertyDescriptor => {
    const original = descriptor.value as (...args: unknown[]) => unknown;
    const methodName = String(propertyKey);

    descriptor.value = async function (
      this: { logger?: LoggerService },
      ...args: unknown[]
    ) {
      this.logger?.[level](`→ ${methodName} called`, { argsCount: args.length });

      try {
        const result = await original.apply(this, args);
        this.logger?.[level](`← ${methodName} completed`);
        return result;
      } catch (error) {
        this.logger?.error(`✗ ${methodName} threw`, error);
        throw error;
      }
    };

    return descriptor;
  };
}
