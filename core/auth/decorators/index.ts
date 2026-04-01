export { Public, IS_PUBLIC_KEY }                           from './public.decorator';
export { Roles, ROLES_KEY }                                from './roles.decorator';
export { Permissions, PERMISSIONS_KEY }                    from './permissions.decorator';
export { CurrentUser, CurrentUserId }                      from './current-user.decorator';
export { CurrentAccount, CurrentAccountId }                from './current-account.decorator';
export { RateLimit, StrictRateLimit, MediumRateLimit, LightRateLimit, RATE_LIMIT_KEY } from './rate-limit.decorator';
export type { RateLimitOptions }                           from './rate-limit.decorator';
export { Idempotent, IDEMPOTENT_KEY }                      from './idempotent.decorator';
export { AuditLog, AUDIT_LOG_KEY }                         from './audit-log.decorator';
export type { AuditLogMeta }                               from './audit-log.decorator';

// ─── Composite decorator ────────────────────────────────────────────────────
import { applyDecorators }                    from '@nestjs/common';
import { ApiBearerAuth, ApiUnauthorizedResponse } from '@nestjs/swagger';

export const Auth = () =>
  applyDecorators(
    ApiBearerAuth('access-token'),
    ApiUnauthorizedResponse({ description: 'Unauthorized' }),
  );
