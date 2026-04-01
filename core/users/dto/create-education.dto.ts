// src/users/education/dto/create-education.dto.ts
import {
  IsDateString,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { sanitizeText } from '../sanitize.helper';
import { USERS_MAX_DESCRIPTION_LENGTH } from '../users.constants';

export class CreateEducationDto {
  @ApiProperty({ example: 'Cairo University' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? sanitizeText(value) : value,
  )
  universityName!: string;

  @ApiProperty({ example: 'Bachelor of Engineering' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? sanitizeText(value) : value,
  )
  degree!: string;

  @ApiProperty({ example: 'Computer Engineering' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? sanitizeText(value) : value,
  )
  fieldOfStudy!: string;

  @ApiPropertyOptional({ example: '2015-09-01' })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({ example: '2020-06-30' })
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @ApiPropertyOptional({ example: 'Graduated with honours.' })
  @IsOptional()
  @IsString()
  @MaxLength(USERS_MAX_DESCRIPTION_LENGTH)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? sanitizeText(value) : value,
  )
  description?: string;
}
