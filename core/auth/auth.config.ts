import { registerAs } from '@nestjs/config';
import {
  IsString,
  IsNumber,
  IsOptional,
  validateSync,
  Min,
} from 'class-validator';
import { plainToInstance } from 'class-transformer';

// ─── Config Shape ─────────────────────────────────────────────────────────────

export interface AuthConfig {
  jwtSecret: string;
  jwtRefreshSecret: string;
  jwtIssuer: string;
  jwtAudience: string;
  accessTokenExpiryMs: number;
  refreshTokenExpiryMs: number;

  twilioAccountSid: string;
  twilioAuthToken: string;
  twilioWhatsAppNumber: string;

  appleTeamId: string;
  appleClientId: string;
  appleKeyId: string;
  applePrivateKey: string;
}

// ─── Validation Class ─────────────────────────────────────────────────────────

class AuthEnvVars {
  @IsString() JWT_SECRET!: string;
  @IsString() JWT_REFRESH_SECRET!: string;
  @IsString() JWT_ISSUER!: string;
  @IsString() JWT_AUDIENCE!: string;
  @IsNumber() @Min(60) JWT_ACCESS_EXPIRY_SECONDS!: number;
  @IsNumber() @Min(3600) JWT_REFRESH_EXPIRY_SECONDS!: number;

  @IsString() TWILIO_ACCOUNT_SID!: string;
  @IsString() TWILIO_AUTH_TOKEN!: string;
  @IsString() TWILIO_WHATSAPP_NUMBER!: string;

  @IsString() @IsOptional() APPLE_TEAM_ID?: string;
  @IsString() @IsOptional() APPLE_CLIENT_ID?: string;
  @IsString() @IsOptional() APPLE_KEY_ID?: string;
  @IsString() @IsOptional() APPLE_PRIVATE_KEY?: string;
}

// ─── Registered Config ────────────────────────────────────────────────────────

export const authConfig = registerAs('auth', (): AuthConfig => {
  const env = plainToInstance(AuthEnvVars, process.env, {
    enableImplicitConversion: true,
  });

  const errors = validateSync(env, { skipMissingProperties: false });
  if (errors.length > 0) {
    throw new Error(
      `Auth config validation failed:\n${errors.map((e) => Object.values(e.constraints ?? {}).join(', ')).join('\n')}`,
    );
  }

  return {
    jwtSecret: env.JWT_SECRET,
    jwtRefreshSecret: env.JWT_REFRESH_SECRET,
    jwtIssuer: env.JWT_ISSUER,
    jwtAudience: env.JWT_AUDIENCE,
    accessTokenExpiryMs: env.JWT_ACCESS_EXPIRY_SECONDS * 1000,
    refreshTokenExpiryMs: env.JWT_REFRESH_EXPIRY_SECONDS * 1000,

    twilioAccountSid: env.TWILIO_ACCOUNT_SID,
    twilioAuthToken: env.TWILIO_AUTH_TOKEN,
    twilioWhatsAppNumber: env.TWILIO_WHATSAPP_NUMBER,

    appleTeamId: env.APPLE_TEAM_ID ?? '',
    appleClientId: env.APPLE_CLIENT_ID ?? '',
    appleKeyId: env.APPLE_KEY_ID ?? '',
    applePrivateKey: env.APPLE_PRIVATE_KEY ?? '',
  };
});
