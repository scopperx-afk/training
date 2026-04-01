// src/users/dto/update-profile-picture.dto.ts
import { IsNotEmpty, IsUrl, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class UpdateProfilePictureDto {
  @ApiProperty({ example: 'https://cdn.example.com/avatars/abc.jpg' })
  @IsUrl({ protocols: ['https'], require_tld: true })
  @IsNotEmpty()
  @MaxLength(500)
  url!: string;
}
