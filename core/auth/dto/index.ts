import {
  IsString,
  IsOptional,
  IsEmail,
  MinLength,
  MaxLength,
  Matches,
  Length,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { normalizeEmail, normalizePhone } from '../auth.utils';

// ─── login.dto.ts ─────────────────────────────────────────────────────────────

export class LoginDto {
  @ApiProperty({
    description: 'Email, username, or phone number',
    example: 'ahmed@example.com',
  })
  @IsString()
  @MaxLength(255)
  @Transform(({ value }) => value?.trim())
  identifier: string;

  @ApiProperty({ example: 'MyP@ssw0rd!' })
  @IsString()
  @MinLength(1)
  password: string;

  @ApiPropertyOptional({ example: 'device-abc-123' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  deviceId?: string;
}

// ─── refresh-token.dto.ts ─────────────────────────────────────────────────────

export class RefreshTokenDto {
  @ApiProperty()
  @IsString()
  refreshToken: string;
}

// ─── logout.dto.ts ────────────────────────────────────────────────────────────

export class LogoutDto {
  @ApiPropertyOptional({
    description: 'Provide to revoke only this device session',
  })
  @IsOptional()
  @IsString()
  refreshToken?: string;

  @ApiPropertyOptional({
    description: 'If true, revokes all sessions for this user',
  })
  @IsOptional()
  logoutAll?: boolean;
}

// ─── forgot-password.dto.ts ───────────────────────────────────────────────────

export class ForgotPasswordDto {
  @ApiProperty({
    example: '+966501234567',
    description: 'Phone number to receive WhatsApp OTP',
  })
  @IsString()
  @Matches(/^\+?[1-9]\d{6,14}$/, {
    message: 'Please enter a valid phone number',
  })
  @Transform(({ value }) => normalizePhone(value))
  phone: string;
}

// ─── reset-password.dto.ts ────────────────────────────────────────────────────

export class ResetPasswordDto {
  @ApiProperty({ description: 'Reset token from OTP verification step' })
  @IsString()
  resetToken: string;

  @ApiProperty({
    description:
      'New password: min 8 chars, must contain uppercase, lowercase, number and special char',
    example: 'NewP@ssw0rd!',
  })
  @IsString()
  @Length(8, 128)
  @Transform(({ value }) => value?.trim())
  newPassword: string;
}

// ─── change-password.dto.ts ───────────────────────────────────────────────────

export class ChangePasswordDto {
  @ApiProperty()
  @IsString()
  currentPassword: string;

  @ApiProperty({ example: 'NewP@ssw0rd!', minLength: 8 })
  @IsString()
  @Length(8, 128)
  @Transform(({ value }) => value?.trim())
  newPassword: string;
}

// ─── verify-phone.dto.ts ──────────────────────────────────────────────────────

export class VerifyPhoneDto {
  @ApiProperty({ example: '+966501234567' })
  @IsString()
  @Matches(/^\+?[1-9]\d{6,14}$/, {
    message: 'Please enter a valid phone number',
  })
  @Transform(({ value }) => normalizePhone(value))
  phone: string;

  @ApiProperty({ example: '257834' })
  @IsString()
  @Length(6, 6, { message: 'OTP must be exactly 6 digits' })
  otp: string;
}

// ─── resend-verification.dto.ts ───────────────────────────────────────────────

export class ResendOtpDto {
  @ApiProperty({ example: '+966501234567' })
  @IsString()
  @Matches(/^\+?[1-9]\d{6,14}$/, {
    message: 'Please enter a valid phone number',
  })
  @Transform(({ value }) => normalizePhone(value))
  phone: string;

  @ApiProperty({ enum: ['phone_verification', 'password_reset'] })
  @IsString()
  purpose: 'phone_verification' | 'password_reset';
}

// ─── check-availability.dto.ts ────────────────────────────────────────────────

export class CheckEmailDto {
  @ApiProperty({ example: 'ahmed@example.com' })
  @IsEmail()
  @MaxLength(255)
  @Transform(({ value }) => normalizeEmail(value))
  email: string;
}

export class CheckUsernameDto {
  @ApiProperty({ example: 'ahmed_m' })
  @IsString()
  @MinLength(3)
  @MaxLength(50)
  @Matches(/^[a-zA-Z0-9_]+$/)
  @Transform(({ value }) => value?.trim().toLowerCase())
  username: string;
}

export class CheckPhoneDto {
  @ApiProperty({ example: '+966501234567' })
  @IsString()
  @Matches(/^\+?[1-9]\d{6,14}$/)
  @Transform(({ value }) => normalizePhone(value))
  phone: string;
}

// ─── social-auth.dto.ts ───────────────────────────────────────────────────────

export class AppleAuthDto {
  @ApiProperty({ description: 'Apple identity token from iOS SDK' })
  @IsString()
  identityToken: string;

  @ApiPropertyOptional({
    description: 'User info (only sent on first Apple login)',
  })
  @IsOptional()
  user?: {
    name?: { firstName?: string; lastName?: string };
    email?: string;
  };

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  deviceId?: string;
}
