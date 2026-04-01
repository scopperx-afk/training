import { Injectable } from '@nestjs/common';
import { IEventMiddleware, PublishedEvent, HandlerResult } from './events.types';

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

interface CircuitRecord {
  state:       CircuitState;
  failures:    number;
  windowStart: number;
  openedAt?:   number;
  lastActivity: number; // ms — used to evict inactive records
}

export interface CircuitBreakerOptions {
  /** Failures within `windowMs` before tripping (default: 5) */
  failureThreshold?: number;
  /** Rolling window for counting failures in ms (default: 10_000) */
  windowMs?: number;
  /** OPEN → HALF_OPEN cooldown in ms (default: 30_000) */
  cooldownMs?: number;
  /** How often to sweep inactive circuits in ms (default: 300_000 = 5 min) */
  cleanupIntervalMs?: number;
  inactiveTtlMs?: number;
  onStateChange?: (eventName: string, from: CircuitState, to: CircuitState) => void;
  excludedEvents?: string[];
}

@Injectable()
export class CircuitBreakerMiddleware implements IEventMiddleware {
  private readonly circuits    = new Map<string, CircuitRecord>();
  private readonly threshold:   number;
  private readonly windowMs:    number;
  private readonly cooldownMs:  number;
  private readonly inactiveTtl: number;
  private readonly onStateChange?: CircuitBreakerOptions['onStateChange'];
  private readonly excluded:    Set<string>;
  private cleanupTimer:         NodeJS.Timeout | null = null;

  constructor(options: CircuitBreakerOptions = {}) {
    this.threshold    = options.failureThreshold  ?? 5;
    this.windowMs     = options.windowMs           ?? 10_000;
    this.cooldownMs   = options.cooldownMs         ?? 30_000;
    this.inactiveTtl  = options.inactiveTtlMs      ?? 600_000;
    this.onStateChange = options.onStateChange;
    this.excluded      = new Set(options.excludedEvents ?? []);

    const intervalMs = options.cleanupIntervalMs ?? 300_000;
    if (intervalMs > 0) {
      this.cleanupTimer = setInterval(() => this.sweepInactive(), intervalMs);
      this.cleanupTimer.unref?.();
    }
  }

  // ─── IEventMiddleware ─────────────────────────────────────────────────────

  before(event: PublishedEvent): boolean {
    if (this.excluded.has(event.eventName)) return true;

    const circuit = this.getOrCreate(event.eventName);
    const now     = Date.now();

    circuit.lastActivity = now;

    if (circuit.state === 'OPEN') {
      if (circuit.openedAt && now - circuit.openedAt >= this.cooldownMs) {
        this.transition(event.eventName, circuit, 'HALF_OPEN');
        return true; // allow one probe
      }
      return false; // still open — veto
    }

    return true; // CLOSED or HALF_OPEN
  }

  after(event: PublishedEvent, handlerResults: HandlerResult[]): void {
    if (this.excluded.has(event.eventName)) return;

    const circuit   = this.getOrCreate(event.eventName);
    const now       = Date.now();
    const hasErrors = handlerResults.some((r) => r.status === 'rejected');

    circuit.lastActivity = now;

    if (circuit.state === 'HALF_OPEN') {
      hasErrors ? this.transition(event.eventName, circuit, 'OPEN')
                : this.reset(event.eventName, circuit);
      return;
    }

    if (!hasErrors) {
      // Success — reset window if stale
      if (now - circuit.windowStart > this.windowMs) {
        circuit.failures    = 0;
        circuit.windowStart = now;
      }
      return;
    }

    // Handler failed in CLOSED state
    if (now - circuit.windowStart > this.windowMs) {
      circuit.failures    = 1;
      circuit.windowStart = now;
    } else {
      circuit.failures += 1;
    }

    if (circuit.failures >= this.threshold) {
      this.transition(event.eventName, circuit, 'OPEN');
    }
  }

  // ─── Diagnostics ─────────────────────────────────────────────────────────

  getSnapshot(): Record<string, { state: CircuitState; failures: number }> {
    const result: Record<string, { state: CircuitState; failures: number }> = {};
    for (const [name, c] of this.circuits.entries()) {
      result[name] = { state: c.state, failures: c.failures };
    }
    return result;
  }

  resetCircuit(eventName: string): void {
    const circuit = this.circuits.get(eventName);
    if (circuit) this.reset(eventName, circuit);
  }

  sweepInactive(): void {
    const now = Date.now();
    for (const [name, circuit] of this.circuits.entries()) {
      if (
        circuit.state    === 'CLOSED' &&
        circuit.failures === 0        &&
        now - circuit.lastActivity > this.inactiveTtl
      ) {
        this.circuits.delete(name);
      }
    }
  }

  /** Stops cleanup timer. Call during graceful shutdown or in tests. */
  destroy(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }

  // ─── Private ─────────────────────────────────────────────────────────────

  private getOrCreate(eventName: string): CircuitRecord {
    let c = this.circuits.get(eventName);
    if (!c) {
      c = { state: 'CLOSED', failures: 0, windowStart: Date.now(), lastActivity: Date.now() };
      this.circuits.set(eventName, c);
    }
    return c;
  }

  private transition(name: string, circuit: CircuitRecord, to: CircuitState): void {
    const from = circuit.state;
    circuit.state = to;
    if (to === 'OPEN') circuit.openedAt = Date.now();
    try { this.onStateChange?.(name, from, to); } catch { /* never crash */ }
  }

  private reset(name: string, circuit: CircuitRecord): void {
    const from = circuit.state;
    circuit.state       = 'CLOSED';
    circuit.failures    = 0;
    circuit.windowStart = Date.now();
    circuit.openedAt    = undefined;
    try { this.onStateChange?.(name, from, 'CLOSED'); } catch { /* never crash */ }
  }
}
