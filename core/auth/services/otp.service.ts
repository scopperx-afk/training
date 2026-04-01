import { Injectable, Inject } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { RedisService } from '../../../infrastructures/redis';
import { LoggerService } from '../../../infrastructures/logger';
import { authConfig } from '../auth.config';
import {
  AUTH_CACHE_KEYS,
  AUTH_CACHE_TTL,
  OTP_CONFIG,
  OtpPurpose,
} from '../auth.constants';
import { OtpRecord } from '../auth.types';
import {
  generateOtp,
  hashSha256,
  expiresAt,
  isExpired,
  secondsUntil,
} from '../auth.utils';
import {
  ExpiredOtpException,
  InvalidOtpException,
  OtpMaxAttemptsException,
  OtpRateLimitedException,
} from '../auth.errors';
import { TwilioService } from './twilio.service';

@Injectable()
export class OtpService {
  private readonly log: ReturnType<LoggerService['child']>;

  constructor(
    private readonly redis: RedisService,
    private readonly twilio: TwilioService,
    private readonly logger: LoggerService,

    @Inject(authConfig.KEY)
    private readonly config: ConfigType<typeof authConfig>,
  ) {
    this.log = logger.child('OtpService');
  }

  // ─── Send ──────────────────────────────────────────────────────────────────

  async sendPhoneVerificationOtp(
    phone: string,
  ): Promise<{ expiresInSeconds: number }> {
    return this.send(phone, 'phone_verification');
  }

  async sendPasswordResetOtp(
    phone: string,
  ): Promise<{ expiresInSeconds: number }> {
    return this.send(phone, 'password_reset');
  }

  async resendOtp(
    phone: string,
    purpose: OtpPurpose,
  ): Promise<{ expiresInSeconds: number }> {
    // Delete existing to bypass cooldown for explicit resend action
    await this.redis.del(AUTH_CACHE_KEYS.otp(phone, purpose));
    await this.redis.del(AUTH_CACHE_KEYS.otpRateLimit(phone));
    return this.send(phone, purpose);
  }

  // ─── Verify ───────────────────────────────────────────────────────────────

  async verifyOtp(
    phone: string,
    otp: string,
    purpose: OtpPurpose,
  ): Promise<void> {
    const record = await this.getRecord(phone, purpose);

    if (!record) {
      throw new ExpiredOtpException();
    }

    if (isExpired(record.expiresAt)) {
      await this.deleteRecord(phone, purpose);
      throw new ExpiredOtpException();
    }

    if (record.attempts >= OTP_CONFIG.maxAttempts) {
      await this.deleteRecord(phone, purpose);
      throw new OtpMaxAttemptsException();
    }

    record.attempts += 1;
    await this.saveRecord(phone, purpose, record);

    const hash = hashSha256(otp);
    if (hash !== record.otpHash) {
      const left = OTP_CONFIG.maxAttempts - record.attempts;
      this.log.warn('OTP verification failed', {
        phone,
        purpose,
        attemptsLeft: left,
      });
      throw new InvalidOtpException(left);
    }

    await this.deleteRecord(phone, purpose);
    this.log.info('OTP verified', { phone, purpose });
  }

  // ─── Internal ─────────────────────────────────────────────────────────────

  private async send(
    phone: string,
    purpose: OtpPurpose,
  ): Promise<{ expiresInSeconds: number }> {
    await this.checkRateLimit(phone);

    const otp = generateOtp(OTP_CONFIG.length);
    const otpHash = hashSha256(otp);
    const expiry = expiresAt(OTP_CONFIG.expirySeconds);

    const record: OtpRecord = {
      phone,
      otpHash,
      purpose,
      expiresAt: expiry,
      attempts: 0,
      createdAt: new Date().toISOString(),
    };

    await this.saveRecord(phone, purpose, record);
    await this.setRateLimit(phone);

    try {
      await this.twilio.sendWhatsAppOtp(phone, otp, purpose);
      this.log.info('OTP dispatched', { phone, purpose });
    } catch (err) {
      // Roll back the record so user can retry
      await this.deleteRecord(phone, purpose);
      throw err;
    }

    return { expiresInSeconds: OTP_CONFIG.expirySeconds };
  }

  private async checkRateLimit(phone: string): Promise<void> {
    const key = AUTH_CACHE_KEYS.otpRateLimit(phone);
    const val = await this.redis.get(key);

    if (val) {
      const ttl = await this.redis.ttl(key);
      throw new OtpRateLimitedException(
        ttl > 0 ? ttl : OTP_CONFIG.rateLimitSeconds,
      );
    }
  }

  private async setRateLimit(phone: string): Promise<void> {
    await this.redis.set(AUTH_CACHE_KEYS.otpRateLimit(phone), '1', {
      ttlSeconds: OTP_CONFIG.rateLimitSeconds,
    });
  }

  private async getRecord(
    phone: string,
    purpose: OtpPurpose,
  ): Promise<OtpRecord | null> {
    const raw = await this.redis.get(AUTH_CACHE_KEYS.otp(phone, purpose));
    if (!raw) return null;

    try {
      return JSON.parse(raw) as OtpRecord;
    } catch {
      return null;
    }
  }

  private async saveRecord(
    phone: string,
    purpose: OtpPurpose,
    record: OtpRecord,
  ): Promise<void> {
    const ttl = secondsUntil(record.expiresAt) || OTP_CONFIG.expirySeconds;
    await this.redis.set(
      AUTH_CACHE_KEYS.otp(phone, purpose),
      JSON.stringify(record),
      { ttlSeconds: ttl },
    );
  }

  private async deleteRecord(
    phone: string,
    purpose: OtpPurpose,
  ): Promise<void> {
    await this.redis.del(AUTH_CACHE_KEYS.otp(phone, purpose));
  }
}
