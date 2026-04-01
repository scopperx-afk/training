// src/users/dto/update-phone.dto.ts
import { IsNotEmpty, IsPhoneNumber } from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import { normalizePhone } from '../sanitize.helper';

export class UpdatePhoneDto {
  @ApiProperty({ example: '+201012345678' })
  @IsPhoneNumber()
  @IsNotEmpty()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? normalizePhone(value) : value,
  )
  phone!: string;
}
