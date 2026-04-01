import { isoNow } from './cache.utils';

// ─── State Machine ────────────────────────────────────────────────────────────

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface CircuitBreakerSnapshot {
  state:              CircuitState;
  failureCount:       number;
  successCount:       number;
  lastFailureAt:      string | null;
  lastStateChangeAt:  string;
  /** ISO-8601 timestamp when an OPEN circuit will attempt its first probe. */
  nextProbeAt:        string | null;
}

export interface CircuitBreakerOptions {
  /**
   * Number of consecutive failures required to OPEN the circuit.
   * @default 5
   */
  failureThreshold?: number;

  /**
   * Number of consecutive successes in HALF_OPEN state required to CLOSE the circuit.
   * @default 2
   */
  successThreshold?: number;

  /**
   * How long (ms) the circuit stays OPEN before transitioning to HALF_OPEN for probing.
   * @default 30_000 (30 seconds)
   */
  openDurationMs?: number;

  /**
   * Called whenever the circuit transitions between states.
   * Wire up your metrics / logger here.
   */
  onStateChange?: (from: CircuitState, to: CircuitState, ctx: CircuitBreakerSnapshot) => void;
}

// ─── Circuit Breaker ──────────────────────────────────────────────────────────

/**
 * CacheCircuitBreaker
 *
 * Protects an L2 adapter (Redis) from cascading failures.
 *
 * State machine:
 *
 *   CLOSED ──(N failures)──▶ OPEN ──(openDurationMs elapsed)──▶ HALF_OPEN
 *     ▲                                                               │
 *     └───────────────(M successes)──────────────────────────────────┘
 *                         │
 *   HALF_OPEN ──(1 failure)──▶ OPEN  (reset probe window)
 *
 * CLOSED     — normal operation; all calls pass through to L2.
 * OPEN       — L2 is assumed DOWN; all calls are rejected immediately with
 *              CacheCircuitOpenError, so CacheService falls back to L1.
 * HALF_OPEN  — L2 is being probed; ONE call is allowed through at a time.
 *              Success → CLOSED. Failure → OPEN again.
 *
 * Usage (inside MultiLayerCacheAdapter):
 * ──────────────────────────────────────
 *   const breaker = new CacheCircuitBreaker({ failureThreshold: 5 });
 *
 *   try {
 *     result = await breaker.call(() => this.l2.get(key));
 *   } catch (err) {
 *     if (err instanceof CacheCircuitOpenError) {
 *       // Circuit is OPEN — fall back to L1 silently
 *       return undefined;
 *     }
 *     throw err;
 *   }
 */
export class CacheCircuitBreaker {
  private state: CircuitState = 'CLOSED';

  private failureCount    = 0;
  private successCount    = 0;
  private lastFailureAt:  string | null = null;
  private lastStateChangeAt             = isoNow();
  private openedAt:       number | null = null;

  /** Serialise concurrent HALF_OPEN probes: only one probe at a time. */
  private probeInFlight   = false;

  private readonly failureThreshold: number;
  private readonly successThreshold: number;
  private readonly openDurationMs:   number;
  private readonly onStateChange?:   CircuitBreakerOptions['onStateChange'];

  constructor(options: CircuitBreakerOptions = {}) {
    this.failureThreshold = options.failureThreshold ?? 5;
    this.successThreshold = options.successThreshold ?? 2;
    this.openDurationMs   = options.openDurationMs   ?? 30_000;
    this.onStateChange    = options.onStateChange;
  }

  // ─── Public API ───────────────────────────────────────────────────────────────

  /**
   * call<T>(fn)
   *
   * Executes `fn` through the circuit breaker.
   *
   * - CLOSED:    fn runs normally; failures increment the counter.
   * - OPEN:      throws CacheCircuitOpenError immediately (no fn call).
   * - HALF_OPEN: if no probe in flight, ONE fn call is allowed; otherwise throws.
   *
   * @throws CacheCircuitOpenError when the circuit is OPEN or a HALF_OPEN probe is already in flight.
   */
  async call<T>(fn: () => Promise<T>): Promise<T> {
    this.evaluateTransition();

    if (this.state === 'OPEN') {
      throw new CacheCircuitOpenError(this.snapshot());
    }

    if (this.state === 'HALF_OPEN') {
      if (this.probeInFlight) {
        // Another probe is already running — reject this call to avoid flooding L2
        throw new CacheCircuitOpenError(this.snapshot());
      }
      this.probeInFlight = true;
    }

    try {
      const result = await fn();
      this.onSuccess();
      return result;
    } catch (err) {
      this.onFailure();
      throw err;
    } finally {
      if (this.state === 'HALF_OPEN' || this.probeInFlight) {
        this.probeInFlight = false;
      }
    }
  }

  /**
   * isAvailable()
   *
   * Returns true if the circuit is CLOSED or in HALF_OPEN probe window.
   * Use this for cheap checks before deciding to even attempt an L2 call.
   */
  isAvailable(): boolean {
    this.evaluateTransition();
    return this.state !== 'OPEN';
  }

  /**
   * snapshot()
   *
   * Returns a read-only point-in-time snapshot of the circuit's state.
   * Useful for health endpoints and metrics.
   */
  snapshot(): CircuitBreakerSnapshot {
    this.evaluateTransition();

    const nextProbeAt = this.state === 'OPEN' && this.openedAt !== null
      ? new Date(this.openedAt + this.openDurationMs).toISOString()
      : null;

    return {
      state:             this.state,
      failureCount:      this.failureCount,
      successCount:      this.successCount,
      lastFailureAt:     this.lastFailureAt,
      lastStateChangeAt: this.lastStateChangeAt,
      nextProbeAt,
    };
  }

  /**
   * reset()
   *
   * Manually force the circuit to CLOSED state.
   * Useful in tests or after an operator-initiated recovery.
   */
  reset(): void {
    this.transition('CLOSED');
    this.failureCount  = 0;
    this.successCount  = 0;
    this.openedAt      = null;
    this.probeInFlight = false;
  }

  // ─── State transitions ────────────────────────────────────────────────────────

  /**
   * evaluateTransition()
   *
   * Checks if an OPEN circuit has been open long enough to attempt a probe.
   * Transitions OPEN → HALF_OPEN when the cooldown has elapsed.
   * Called at the start of every `call()` and `isAvailable()`.
   */
  private evaluateTransition(): void {
    if (
      this.state === 'OPEN' &&
      this.openedAt !== null &&
      Date.now() - this.openedAt >= this.openDurationMs
    ) {
      this.transition('HALF_OPEN');
    }
  }

  private onSuccess(): void {
    if (this.state === 'HALF_OPEN') {
      this.successCount++;
      if (this.successCount >= this.successThreshold) {
        this.transition('CLOSED');
        this.failureCount = 0;
        this.successCount = 0;
        this.openedAt     = null;
      }
    } else if (this.state === 'CLOSED') {
      // Reset failure count on any success in CLOSED state
      this.failureCount = 0;
    }
  }

  private onFailure(): void {
    this.lastFailureAt = isoNow();

    if (this.state === 'HALF_OPEN') {
      // A failure during probing immediately re-opens the circuit
      this.successCount = 0;
      this.transition('OPEN');
      this.openedAt     = Date.now();
      return;
    }

    this.failureCount++;
    if (this.state === 'CLOSED' && this.failureCount >= this.failureThreshold) {
      this.transition('OPEN');
      this.openedAt = Date.now();
    }
  }

  private transition(to: CircuitState): void {
    if (this.state === to) return;

    const from        = this.state;
    this.state        = to;
    this.lastStateChangeAt = isoNow();

    this.onStateChange?.(from, to, this.snapshot());
  }
}

// ─── Error ────────────────────────────────────────────────────────────────────

/**
 * CacheCircuitOpenError
 *
 * Thrown by CacheCircuitBreaker.call() when the circuit is OPEN.
 * MultiLayerCacheAdapter catches this and silently falls back to L1.
 * It MUST NOT propagate to domain callers.
 */
export class CacheCircuitOpenError extends Error {
  constructor(public readonly snapshot: CircuitBreakerSnapshot) {
    super(
      `[CacheCircuitBreaker] Circuit is ${snapshot.state}. ` +
      `L2 calls rejected until ${snapshot.nextProbeAt ?? 'manual reset'}.`,
    );
    this.name = 'CacheCircuitOpenError';
  }
}
