import { IEventMiddleware } from './events.types';
import { CorrelationMiddleware }      from './correlation.middleware';
import { DeduplicationMiddleware }    from './events.dedup';
import { AuditLogMiddleware }         from './audit-log.middleware';
import { TracingMiddleware }          from './tracing.middleware';
import { CircuitBreakerMiddleware }   from './circuit-breaker.middleware';

// ─── Tier constants ───────────────────────────────────────────────────────────

const TIERS: Array<{ name: string; types: Function[] }> = [
  {
    name:  'Tier 1 — Enrichment',
    types: [CorrelationMiddleware],
  },
  {
    name:  'Tier 2 — Filtering',
    types: [DeduplicationMiddleware],
  },
  {
    name:  'Tier 3 — Observation',
    types: [AuditLogMiddleware, TracingMiddleware],
  },
  {
    name:  'Tier 4 — Protection',
    types: [CircuitBreakerMiddleware],
  },
];

function tierOf(mw: IEventMiddleware): number {
  for (let i = 0; i < TIERS.length; i++) {
    if (TIERS[i].types.some((T) => mw instanceof T)) return i;
  }
  return -1; // custom / unknown — no tier constraint
}

// ─── Validator ────────────────────────────────────────────────────────────────

export function validateMiddlewareOrder(
  middleware: IEventMiddleware[],
): IEventMiddleware[] {
  let lastTier     = -1;
  let lastTierName = 'none';

  for (const mw of middleware) {
    const tier = tierOf(mw);
    if (tier === -1) continue; // custom — skip tier check

    if (tier < lastTier) {
      throw new Error(
        `[EventsModule] Middleware order violation: ` +
        `${mw.constructor.name} (${TIERS[tier].name}) must come BEFORE ` +
        `anything in "${lastTierName}". ` +
        `Correct order: Correlation → Deduplication → Audit/Tracing → CircuitBreaker. ` +
        `See events.middleware-order.ts for details.`,
      );
    }

    if (tier > lastTier) {
      lastTier     = tier;
      lastTierName = TIERS[tier].name;
    }
  }

  return middleware;
}

// ─── Preset factory ───────────────────────────────────────────────────────────

export interface DefaultMiddlewareStackOptions {
  /** Tier 1 — injects correlationId/requestId/actorId from ALS */
  correlation?: CorrelationMiddleware;
  /** Tier 2 — blocks duplicate eventIds */
  dedup?: DeduplicationMiddleware;
  /** Tier 3 — records audit trail */
  audit?: AuditLogMiddleware;
  /** Tier 3 — propagates OTel spans */
  tracing?: TracingMiddleware;
  /** Tier 3 — records Prometheus counters */
  metrics?: IEventMiddleware;
  /** Tier 4 — trips circuit on handler storms */
  circuit?: CircuitBreakerMiddleware;
  /**
   * Additional custom middleware injected at the END of the stack,
   * after all tier-assigned middleware.
   */
  custom?: IEventMiddleware[];
}

export function createDefaultMiddlewareStack(
  options: DefaultMiddlewareStackOptions,
): IEventMiddleware[] {
  const stack: IEventMiddleware[] = [];

  // Tier 1 — Enrichment
  if (options.correlation) stack.push(options.correlation);

  // Tier 2 — Filtering
  if (options.dedup) stack.push(options.dedup);

  // Tier 3 — Observation (order within tier doesn't matter)
  if (options.audit)   stack.push(options.audit);
  if (options.tracing) stack.push(options.tracing);
  if (options.metrics) stack.push(options.metrics);

  // Tier 4 — Protection
  if (options.circuit) stack.push(options.circuit);

  // Custom (appended after all tiers)
  if (options.custom) stack.push(...options.custom);

  return stack;
}
