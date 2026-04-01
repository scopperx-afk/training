// src/users/work/dto/create-work.dto.ts
import {
  IsBoolean,
  IsDateString,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { sanitizeText } from '../sanitize.helper';
import { USERS_MAX_DESCRIPTION_LENGTH } from '../users.constants';

export class CreateWorkDto {
  @ApiProperty({ example: 'alfa company' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? sanitizeText(value) : value,
  )
  companyName!: string;

  @ApiProperty({ example: 'Senior' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? sanitizeText(value) : value,
  )
  position!: string;

  @ApiPropertyOptional({ example: 'Cairo, Egypt' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? sanitizeText(value) : value,
  )
  location?: string;

  @ApiProperty({ example: '2020-01-01' })
  @IsDateString()
  startDate!: string;

  @ApiPropertyOptional({ example: '2023-12-31' })
  @IsOptional()
  @ValidateIf((o: CreateWorkDto) => !o.isCurrent)
  @IsDateString()
  endDate?: string;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  isCurrent?: boolean;

  @ApiPropertyOptional({ example: 'Responsible for...' })
  @IsOptional()
  @IsString()
  @MaxLength(USERS_MAX_DESCRIPTION_LENGTH)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? sanitizeText(value) : value,
  )
  description?: string;
}
