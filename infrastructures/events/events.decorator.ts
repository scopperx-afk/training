import { EventName } from './events.types';
import { ON_EVENT_METADATA_KEY } from './events.constants';

// Re-export so consumers that only import from this file get the key too.
export { ON_EVENT_METADATA_KEY };

// ─── @OnEvent ─────────────────────────────────────────────────────────────────
export function OnEvent(
  eventName: EventName,
  options:   OnEventOptions = {},
): MethodDecorator {
  return (
    target:      object,
    propertyKey: string | symbol,
    descriptor:  PropertyDescriptor,
  ): PropertyDescriptor => {
    const existing: OnEventMetadata[] =
      Reflect.getMetadata(ON_EVENT_METADATA_KEY, target.constructor) ?? [];

    existing.push({
      eventName,
      methodName: String(propertyKey),
      once:       options.once  ?? false,
      label:      options.label ?? `${target.constructor.name}.${String(propertyKey)}`,
    });

    Reflect.defineMetadata(ON_EVENT_METADATA_KEY, existing, target.constructor);
    return descriptor;
  };
}

export interface OnEventOptions {
  /**
   * Auto-removes the handler after its first invocation.
   * @default false
   */
  once?:  boolean;
  /**
   * Human-readable label for EventsService.listSubscriptions().
   * Defaults to 'ClassName.methodName'.
   */
  label?: string;
}

export interface OnEventMetadata {
  eventName:  EventName;
  methodName: string;
  once:       boolean;
  label:      string;
}

// ─── @EventSource ─────────────────────────────────────────────────────────────
export function EventSource(source: string): ClassDecorator {
  return (target: Function): void => {
    Reflect.defineMetadata('events:source', source, target);
  };
}

export function getEventSource(target: Function): string | undefined {
  return Reflect.getMetadata('events:source', target) as string | undefined;
}

// ─── @RequiresEventVersion ────────────────────────────────────────────────────
export function RequiresEventVersion(version: number): MethodDecorator {
  return (
    _target:     object,
    propertyKey: string | symbol,
    descriptor:  PropertyDescriptor,
  ): PropertyDescriptor => {
    const original = descriptor.value as (...args: unknown[]) => unknown;

    descriptor.value = function (...args: unknown[]) {
      const event = args[0] as { version?: number; eventName?: string; eventId?: string };

      if (event?.version !== version) {
        throw new Error(
          `[EventsModule] @RequiresEventVersion(${version}) failed on ` +
          `${String(propertyKey)}: received v${event?.version ?? 'unknown'} ` +
          `for event "${event?.eventName ?? 'unknown'}" (id: ${event?.eventId ?? 'unknown'}).`,
        );
      }

      return original.apply(this, args);
    };

    return descriptor;
  };
}
