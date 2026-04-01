// ─── Types ────────────────────────────────────────────────────────────────────

export interface TraceContext {
  /** 32-hex-char W3C trace ID */
  traceId?: string;
  /** 16-hex-char W3C span ID */
  spanId?: string;
  /**
   * W3C trace flags bitmask.
   * Bit 0 = sampled.  1 = sampled, 0 = not sampled.
   */
  traceFlags?: number;
  /** True when the span has been sampled by the OTel SDK */
  sampled?: boolean;
}


// ─── OTel lazy loader ─────────────────────────────────────────────────────────

// Type-only import to avoid a hard dependency — actual require() is deferred.
type OtelApi = typeof import('@opentelemetry/api');

let _otelApi: OtelApi | null | undefined = undefined; // undefined = not yet attempted

function tryLoadOtelApi(): OtelApi | null {
  if (_otelApi !== undefined) return _otelApi;

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    _otelApi = require('@opentelemetry/api') as OtelApi;
  } catch {
    _otelApi = null; // package absent — don't retry
  }

  return _otelApi;
}

// ─── Public helpers ───────────────────────────────────────────────────────────

export function getCurrentTraceContext(): TraceContext {
  const api = tryLoadOtelApi();
  if (!api) return {};

  const span = api.trace.getActiveSpan();
  if (!span) return {};

  const ctx = span.spanContext();
  if (!api.isSpanContextValid(ctx)) return {};

  return {
    traceId:    ctx.traceId,
    spanId:     ctx.spanId,
    traceFlags: ctx.traceFlags,
    sampled:    (ctx.traceFlags & 0x01) === 1,
  };
}

export function injectTraceContext(
  metadata: Record<string, unknown>,
): Record<string, unknown> {
  const trace = getCurrentTraceContext();

  if (trace.traceId)    metadata['traceId']    = trace.traceId;
  if (trace.spanId)     metadata['spanId']      = trace.spanId;
  if (trace.traceFlags !== undefined) metadata['traceFlags'] = trace.traceFlags;

  return metadata;
}

export function hasActiveTrace(): boolean {
  const api = tryLoadOtelApi();
  if (!api) return false;

  const span = api.trace.getActiveSpan();
  if (!span) return false;

  const ctx = span.spanContext();
  return api.isSpanContextValid(ctx);
}
