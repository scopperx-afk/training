import { SetMetadata, applyDecorators } from '@nestjs/common';
import { Throttle }                     from '@nestjs/throttler';

export const RATE_LIMIT_KEY = 'rateLimit';

export interface RateLimitOptions {
  limit:  number;
  ttl:    number;
  name?:  string;
}


export const RateLimit = (opts: RateLimitOptions) =>
  applyDecorators(
    Throttle({ default: { limit: opts.limit, ttl: opts.ttl } }),
    SetMetadata(RATE_LIMIT_KEY, opts),
  );

// ─── Preset helpers ───────────────────────────────────────────────────────────

export const StrictRateLimit = () => RateLimit({ limit: 5, ttl: 60_000 });

export const MediumRateLimit = () => RateLimit({ limit: 20, ttl: 60_000 });

export const LightRateLimit  = () => RateLimit({ limit: 60, ttl: 60_000 });
