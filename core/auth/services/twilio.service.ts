import { Injectable, Inject, Optional } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { LoggerService } from '../../../infrastructures/logger';
import { authConfig } from '../auth.config';

@Injectable()
export class TwilioService {
  private readonly log: ReturnType<LoggerService['child']>;
  private twilio: any;

  constructor(
    @Inject(authConfig.KEY)
    private readonly config: ConfigType<typeof authConfig>,

    private readonly logger: LoggerService,
  ) {
    this.log = logger.child('TwilioService');
    this.initClient();
  }

  private initClient(): void {
    const { twilioAccountSid, twilioAuthToken } = this.config;

    if (twilioAccountSid && twilioAuthToken) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const Twilio = require('twilio');
      this.twilio = Twilio(twilioAccountSid, twilioAuthToken);
      this.log.info('Twilio client initialized');
    } else {
      this.log.warn(
        'Twilio credentials not configured — OTPs will be logged only (dev mode)',
      );
    }
  }

  // ─── Public API ──────────────────────────────────────────────────────────────

  async sendWhatsAppOtp(
    phone: string,
    otp: string,
    purpose: string,
  ): Promise<void> {
    const body = this.buildMessage(otp, purpose);
    const to = this.toWhatsAppNumber(phone);
    const from = `whatsapp:${this.config.twilioWhatsAppNumber}`;

    if (!this.twilio) {
      this.log.warn('[DEV] WhatsApp OTP not sent', { phone, otp, purpose });
      return;
    }

    try {
      const result = await this.twilio.messages.create({ body, from, to });
      this.log.info('WhatsApp OTP sent', { phone, purpose, sid: result.sid });
    } catch (err) {
      this.log.error('Failed to send WhatsApp OTP', err, { phone, purpose });
      throw err;
    }
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────────

  private toWhatsAppNumber(phone: string): string {
    const normalized = phone.startsWith('+') ? phone : `+${phone}`;
    return `whatsapp:${normalized}`;
  }

  private buildMessage(otp: string, purpose: string): string {
    const messages: Record<string, string> = {
      phone_verification: `✅ Your verification code is: *${otp}*\n\nThis code expires in 10 minutes.\n\nWelcome aboard!`,
      password_reset: `🔐 Your password reset code is: *${otp}*\n\nThis code expires in 10 minutes.\n\nIf you didn't request this, please ignore.`,
    };

    return (
      messages[purpose] ??
      `Your verification code is: *${otp}*\n\nExpires in 10 minutes.`
    );
  }
}
