import { Test, TestingModule }                              from '@nestjs/testing';
import { INestApplication, Injectable, Module }             from '@nestjs/common';
import { EventsModule }               from './events.module';
import { EventsService }              from './events.service';
import { EventContextService }        from './events.context';
import { EventBusAdapter }            from './event-bus.adapter';
import { InMemoryEventBusAdapter }    from './in-memory-event-bus.adapter';
import { OnEvent }                    from './events.decorator';
import { CircuitBreakerMiddleware }   from './circuit-breaker.middleware';
import { CorrelationMiddleware }      from './correlation.middleware';
import { AuditLogMiddleware }         from './audit-log.middleware';
import { InProcessDeduplicationStore, DeduplicationMiddleware } from './events.dedup';
import { createDefaultMiddlewareStack, validateMiddlewareOrder } from './events.middleware-order';
import { createEventName, createEvent } from './events.utils';
import { HandlerResult, PublishedEvent } from './events.types';

// ─── Domain setup ─────────────────────────────────────────────────────────────

const ORDER_PAID  = createEventName('orders', 'paid');
const ITEM_ADDED  = createEventName('cart', 'item-added');
const NEVER_FIRES = createEventName('never', 'fires');

interface OrderPaidPayload { orderId: string; amount: number }

const captured: PublishedEvent<OrderPaidPayload>[] = [];

@Injectable()
class OrdersListener {
  @OnEvent(ORDER_PAID)
  handlePaid(event: PublishedEvent<OrderPaidPayload>): void {
    captured.push(event);
  }
}

async function buildApp(
  opts: Record<string, unknown> = {},
): Promise<{ app: INestApplication; events: EventsService; ctx: EventContextService }> {
  @Module({
    imports:   [EventsModule.forRoot({ dispatchMode: 'async', safeHandlers: true, ...opts })],
    providers: [OrdersListener],
  })
  class TestApp {}

  const ref = await Test.createTestingModule({ imports: [TestApp] }).compile();
  const app = ref.createNestApplication();
  await app.init();

  return {
    app,
    events: ref.get(EventsService),
    ctx:    ref.get(EventContextService),
  };
}

// ─── Suite ────────────────────────────────────────────────────────────────────

describe('Events e2e', () => {
  let app:    INestApplication;
  let events: EventsService;
  let ctx:    EventContextService;

  beforeAll(async () => {
    ({ app, events, ctx } = await buildApp());
  });

  afterAll(async () => { await app.close(); });
  beforeEach(() => { captured.length = 0; });

  // ─── @OnEvent auto-discovery ──────────────────────────────────────────────

  describe('@OnEvent auto-discovery', () => {
    it('handler discovered and invoked', async () => {
      await events.publishAsync(createEvent(ORDER_PAID, 'orders', { orderId: 'o1', amount: 100 }));
      expect(captured).toHaveLength(1);
      expect(captured[0].payload.orderId).toBe('o1');
    });
  });

  // ─── publishAsync HandlerResult[] in e2e ─────────────────────────────────

  describe('publishAsync HandlerResult[]', () => {
    it('returns results with non-empty handlerIds', async () => {
      const results = await events.publishAsync(
        createEvent(ORDER_PAID, 'orders', { orderId: 'r', amount: 1 }),
      );
      expect(results.length).toBeGreaterThanOrEqual(1);
      for (const r of results) {
        expect(r.handlerId).toBeTruthy();
        expect(r.handlerId).not.toBe('unknown');
      }
    });

    it('rejected result handlerId maps to a real subscription', async () => {
      events.subscribe(ORDER_PAID, () => { throw new Error('fail'); }, 'E2EFail');
      const results = await events.publishAsync(
        createEvent(ORDER_PAID, 'orders', { orderId: 'f', amount: 0 }),
      );
      const failed = results.find((r) => r.status === 'rejected');
      expect(failed).toBeDefined();
      expect(failed!.handlerId).not.toBe('unknown');

      const subs = events.listSubscriptions();
      const sub  = subs.find((s) => s.handlerId === failed!.handlerId);
      expect(sub?.label).toBe('E2EFail');

      // cleanup
      events.removeAllListeners(ORDER_PAID);
    });
  });

  // ─── Sync path: after() receives real results ────────────────────────────

  describe('publish() sync path — after() receives real HandlerResult[]', () => {
    it('after() receives HandlerResult[] with status and handlerId', async () => {
      const afterArgs: HandlerResult[][] = [];

      const { app: sApp, events: sEvents } = await buildApp({
        dispatchMode: 'sync',
        safeHandlers: true,
        middleware:   [{
          after: (_, r: HandlerResult[]) => { afterArgs.push(r); },
        }],
      });

      // Register a listener so there's at least one result
      @Module({
        imports:   [EventsModule.forRoot({ dispatchMode: 'sync', safeHandlers: true })],
        providers: [OrdersListener],
      })
      class SyncApp {}

      sEvents.subscribe(ORDER_PAID, () => {});
      await sEvents.publish(createEvent(ORDER_PAID, 'orders', { orderId: 's', amount: 0 }));

      expect(afterArgs.length).toBeGreaterThanOrEqual(1);
      const lastAfter = afterArgs[afterArgs.length - 1];
      expect(lastAfter.length).toBeGreaterThan(0);
      for (const r of lastAfter) {
        expect(r.handlerId).toBeTruthy();
      }

      await sApp.close();
    });
  });

  // ─── ALS context propagation ──────────────────────────────────────────────

  describe('ALS context propagation', () => {
    it('correlationId auto-injected', async () => {
      await ctx.run({ correlationId: 'saga-e2e', requestId: 'req-e2e' }, async () => {
        await events.publishAsync(createEvent(ORDER_PAID, 'orders', { orderId: 'o2', amount: 50 }));
      });
      expect(captured[0].correlationId).toBe('saga-e2e');
      expect(captured[0].requestId).toBe('req-e2e');
    });

    it('no context bleed between calls', async () => {
      await ctx.run({ correlationId: 'ctx-A' }, async () => {
        await events.publishAsync(createEvent(ORDER_PAID, 'orders', { orderId: 'a', amount: 1 }));
      });
      await events.publishAsync(createEvent(ORDER_PAID, 'orders', { orderId: 'b', amount: 2 }));

      expect(captured[0].correlationId).toBe('ctx-A');
      expect(captured[1].correlationId).toBeUndefined();
    });
  });

  // ─── Middleware order enforcement ─────────────────────────────────────────

  describe('middleware order validation', () => {
    it('throws at module init when order is wrong', async () => {
      @Module({
        imports: [EventsModule.forRoot({
          middleware: [
            new AuditLogMiddleware({}),
            new CorrelationMiddleware(new EventContextService()), // WRONG: correlation after audit
          ],
        })],
      })
      class BadOrderApp {}

      await expect(
        Test.createTestingModule({ imports: [BadOrderApp] }).compile(),
      ).rejects.toThrow(/Middleware order violation/);
    });

    it('accepts correct order: Correlation → Audit → Circuit', async () => {
      const ctxSvc = new EventContextService();

      @Module({
        imports: [EventsModule.forRoot({
          middleware: [
            new CorrelationMiddleware(ctxSvc),
            new AuditLogMiddleware({}),
            new CircuitBreakerMiddleware({ cleanupIntervalMs: 0 }),
          ],
        })],
      })
      class GoodOrderApp {}

      const ref = await Test.createTestingModule({ imports: [GoodOrderApp] }).compile();
      const goodApp = ref.createNestApplication();
      await goodApp.init();
      await goodApp.close();
    });
  });

  // ─── createDefaultMiddlewareStack preset ─────────────────────────────────

  describe('createDefaultMiddlewareStack()', () => {
    it('builds a correctly ordered stack', () => {
      const ctxSvc = new EventContextService();
      const stack = createDefaultMiddlewareStack({
        correlation: new CorrelationMiddleware(ctxSvc),
        audit:       new AuditLogMiddleware({}),
        circuit:     new CircuitBreakerMiddleware({ cleanupIntervalMs: 0 }),
      });

      // Validate it — if order is wrong this throws
      expect(() => validateMiddlewareOrder(stack)).not.toThrow();
      expect(stack).toHaveLength(3);
    });

    it('omitting correlation still produces a valid stack', () => {
      const stack = createDefaultMiddlewareStack({
        audit:   new AuditLogMiddleware({}),
        circuit: new CircuitBreakerMiddleware({ cleanupIntervalMs: 0 }),
      });
      expect(() => validateMiddlewareOrder(stack)).not.toThrow();
    });

    it('is usable directly in EventsModule.forRoot()', async () => {
      const ctxSvc = new EventContextService();
      const middleware = createDefaultMiddlewareStack({
        correlation: new CorrelationMiddleware(ctxSvc),
        audit:       new AuditLogMiddleware({}),
      });

      @Module({
        imports: [EventsModule.forRoot({ middleware })],
      })
      class PresetApp {}

      const ref = await Test.createTestingModule({ imports: [PresetApp] }).compile();
      const presetApp = ref.createNestApplication();
      await presetApp.init();
      await presetApp.close();
    });
  });

  // ─── DeduplicationMiddleware ──────────────────────────────────────────────

  describe('DeduplicationMiddleware', () => {
    it('blocks same eventId from being processed twice', async () => {
      const store = new InProcessDeduplicationStore({ cleanupIntervalMs: 0 });
      const { app: dApp, events: dEvents } = await buildApp({
        middleware: [new DeduplicationMiddleware({ store })],
      });

      let count = 0;
      dEvents.subscribe(ITEM_ADDED, () => { count++; });

      const event = createEvent(ITEM_ADDED, 'cart', { sku: 'x' });
      await dEvents.publishAsync(event);
      await dEvents.publishAsync(event); // same eventId

      expect(count).toBe(1);
      store.destroy();
      await dApp.close();
    });
  });

  // ─── publishMany ─────────────────────────────────────────────────────────

  describe('publishMany()', () => {
    it('publishes all events in sequence', async () => {
      await events.publishMany([
        createEvent(ORDER_PAID, 'orders', { orderId: 'x1', amount: 10 }),
        createEvent(ORDER_PAID, 'orders', { orderId: 'x2', amount: 20 }),
      ]);
      expect(captured).toHaveLength(2);
    });
  });

  // ─── waitFor ─────────────────────────────────────────────────────────────

  describe('waitFor()', () => {
    it('resolves with next event', async () => {
      const promise = events.waitFor<OrderPaidPayload>(ORDER_PAID, { timeoutMs: 2000 });
      await events.publishAsync(createEvent(ORDER_PAID, 'orders', { orderId: 'wf', amount: 99 }));
      const result = await promise;
      expect(result.payload.orderId).toBe('wf');
    });

    it('rejects on timeout', async () => {
      await expect(
        events.waitFor(NEVER_FIRES, { timeoutMs: 50 }),
      ).rejects.toThrow(/Timeout/);
    });
  });

  // ─── Adapter override ────────────────────────────────────────────────────

  describe('forRoot() adapter override', () => {
    it('accepts a custom adapter class', async () => {
      @Module({
        imports: [EventsModule.forRoot({}, InMemoryEventBusAdapter)],
      })
      class CustomAdapterApp {}

      const ref = await Test.createTestingModule({
        imports: [CustomAdapterApp],
      }).compile();

      const adapter = ref.get(EventBusAdapter);
      expect(adapter).toBeInstanceOf(InMemoryEventBusAdapter);
      await ref.close();
    });
  });
});
