// src/users/work/dto/update-work.dto.ts
import { PartialType } from '@nestjs/swagger';
import { CreateWorkDto } from './create-work.dto';

export class UpdateWorkDto extends PartialType(CreateWorkDto) {}
