// src/users/education/users-educations.controller.ts
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from './current-user.decorator';
import { UserEducationService } from './services/user-education.service';
import { CreateEducationDto } from './dto/create-education.dto';
import { UpdateEducationDto } from './dto/update-education.dto';
import {
  USERS_DEFAULT_PAGE_LIMIT,
  USERS_MAX_PAGE_LIMIT,
} from './users.constants';

@ApiTags('Users – Education')
@UseGuards(JwtAuthGuard)
@Controller('users/me/educations')
export class UsersEducationsController {
  constructor(private readonly educationService: UserEducationService) {}

  @Get()
  @ApiOperation({ summary: 'List my education records' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  list(
    @CurrentUser('id') userId: string,
    @Query('page') page = 1,
    @Query('limit') limit = USERS_DEFAULT_PAGE_LIMIT,
  ) {
    return this.educationService.listEducations(userId, {
      page: Math.max(1, Number(page)),
      limit: Math.min(Number(limit), USERS_MAX_PAGE_LIMIT),
    });
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get an education record' })
  getOne(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.educationService.getEducation(userId, id);
  }

  @Post()
  @ApiOperation({ summary: 'Add an education record' })
  create(@CurrentUser('id') userId: string, @Body() dto: CreateEducationDto) {
    return this.educationService.createEducation(userId, dto);
  }

  @Patch(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update an education record' })
  update(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateEducationDto,
  ) {
    return this.educationService.updateEducation(userId, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete an education record' })
  remove(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.educationService.deleteEducation(userId, id);
  }
}
