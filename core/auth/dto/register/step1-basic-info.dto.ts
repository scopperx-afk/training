import {
  IsEmail,
  IsString,
  MinLength,
  MaxLength,
  Matches,
  IsOptional,
  IsEnum,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { gender_enum } from '@prisma/client';
import { normalizeEmail, normalizePhone } from '../../auth.utils';

export class RegisterStep1Dto {
  @ApiProperty({ example: 'Ahmed', minLength: 2, maxLength: 100 })
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  @Transform(({ value }) => value?.trim())
  firstName: string;

  @ApiProperty({ example: 'Mohamed', minLength: 2, maxLength: 100 })
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  @Transform(({ value }) => value?.trim())
  lastName: string;

  @ApiProperty({ example: 'ahmed_m', minLength: 3, maxLength: 50 })
  @IsString()
  @MinLength(3)
  @MaxLength(50)
  @Matches(/^[a-zA-Z0-9_]+$/, {
    message: 'Username can only contain letters, numbers and underscores',
  })
  @Transform(({ value }) => value?.trim().toLowerCase())
  username: string;

  @ApiProperty({ example: 'ahmed@example.com' })
  @IsEmail({}, { message: 'Please enter a valid email address' })
  @MaxLength(255)
  @Transform(({ value }) => normalizeEmail(value))
  email: string;

  @ApiProperty({ example: '+966501234567', description: 'E.164 format' })
  @IsString()
  @Matches(/^\+?[1-9]\d{6,14}$/, {
    message: 'Please enter a valid phone number',
  })
  @Transform(({ value }) => normalizePhone(value))
  phone: string;

  @ApiPropertyOptional({ enum: gender_enum })
  @IsOptional()
  @IsEnum(gender_enum)
  gender?: gender_enum;

  @ApiPropertyOptional({
    example: 'SA',
    maxLength: 2,
    description: 'ISO 3166-1 alpha-2 country code',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2)
  @Transform(({ value }) => value?.toUpperCase())
  country?: string;

  @ApiPropertyOptional({ example: 'device-abc-123' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  deviceId?: string;
}
