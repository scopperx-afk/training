import { IBaseEvent, IEventBusAdapter } from './events.interface';
import { EventName, EventHandler, EventSubscription, HandlerResult } from './events.types';

export abstract class EventBusAdapter implements IEventBusAdapter {
  abstract publish<P>(event: IBaseEvent<P>): void | Promise<void>;
  abstract publishMany<P>(events: IBaseEvent<P>[]): void | Promise<void>;
  abstract subscribe<P>(eventName: EventName, handler: EventHandler<P>): EventSubscription;
  abstract unsubscribe<P>(eventName: EventName, handler: EventHandler<P>): void;
  abstract once<P>(eventName: EventName, handler: EventHandler<P>): EventSubscription;
  abstract publishAsync<P>(event: IBaseEvent<P>): Promise<HandlerResult[]>;
  abstract removeAllListeners(eventName?: EventName): void;
  abstract listenerCount(eventName: EventName): number;

  /** Optional lifecycle hooks — override in adapters that need them. */
  onInit?():    void | Promise<void>;
  onDestroy?(): void | Promise<void>;
}
