import { Injectable } from '@nestjs/common';

@Injectable()
export class AuthMetrics {
  private readonly counters = new Map<string, number>();

  record(metric: string, labels?: Record<string, string>): void {
    const key = labels
      ? `${metric}{${Object.entries(labels)
          .map(([k, v]) => `${k}="${v}"`)
          .join(',')}}`
      : metric;

    this.counters.set(key, (this.counters.get(key) ?? 0) + 1);
  }

  recordLoginSuccess(method: 'password' | 'apple' = 'password'): void {
    this.record('auth_login_total', { method, result: 'success' });
  }

  recordLoginFailure(reason: string): void {
    this.record('auth_login_total', { result: 'failure', reason });
  }

  recordRegistration(): void {
    this.record('auth_registration_total', { result: 'success' });
  }

  recordOtpSent(purpose: string): void {
    this.record('auth_otp_sent_total', { purpose });
  }

  recordOtpVerified(purpose: string): void {
    this.record('auth_otp_verified_total', { purpose });
  }

  recordTokenRefresh(): void {
    this.record('auth_token_refresh_total');
  }

  recordPasswordReset(): void {
    this.record('auth_password_reset_total');
  }

  recordAccountLocked(): void {
    this.record('auth_account_locked_total');
  }

  snapshot(): Record<string, number> {
    return Object.fromEntries(this.counters);
  }
}
