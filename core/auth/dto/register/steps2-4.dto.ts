import {
  IsString,
  IsOptional,
  IsUrl,
  MaxLength,
  Length,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';

// ─── Step 2 — Avatar ─────────────────────────────────────────────────────────

export class RegisterStep2Dto {
  /**
   * Either a pre-uploaded URL from StorageService,
   * or a predefined avatar key (e.g. 'avatar_1') from the avatar picker.
   */
  @ApiPropertyOptional({
    example: 'https://cdn.example.com/avatars/avatar_1.png',
    description: 'Pre-uploaded avatar URL or predefined avatar key',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Transform(({ value }) => value?.trim())
  avatarUrl?: string;
}

// ─── Step 3 — Password ───────────────────────────────────────────────────────

export class RegisterStep3Dto {
  @ApiProperty({
    description:
      'Password: min 8 chars, must contain uppercase, lowercase, number and special character',
    example: 'MyP@ssw0rd!',
    minLength: 8,
  })
  @IsString()
  @Length(8, 128)
  @Transform(({ value }) => value?.trim())
  password: string;
}

// ─── Step 4 — Verify OTP ─────────────────────────────────────────────────────

export class RegisterStep4Dto {
  @ApiProperty({
    example: '257834',
    description: '6-digit OTP sent via WhatsApp',
  })
  @IsString()
  @Length(6, 6, { message: 'OTP must be exactly 6 digits' })
  otp: string;
}
