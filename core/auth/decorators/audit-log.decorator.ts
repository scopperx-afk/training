import { SetMetadata } from '@nestjs/common';

export const AUDIT_LOG_KEY = 'auditLog';

export interface AuditLogMeta {
  action:    string;
  resource?: string;
}


export const AuditLog = (action: string, resource?: string) =>
  SetMetadata(AUDIT_LOG_KEY, { action, resource } satisfies AuditLogMeta);
