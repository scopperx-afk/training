// src/users/work/users-work.controller.ts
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
import { UserWorkService } from './services/user-work.service';
import { CreateWorkDto } from './dto/create-work.dto';
import { UpdateWorkDto } from './dto/update-work.dto';
import {
  USERS_DEFAULT_PAGE_LIMIT,
  USERS_MAX_PAGE_LIMIT,
} from './users.constants';

@ApiTags('Users – Work')
@UseGuards(JwtAuthGuard)
@Controller('users/me/work')
export class UsersWorkController {
  constructor(private readonly workService: UserWorkService) {}

  @Get()
  @ApiOperation({ summary: 'List my work experiences' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  list(
    @CurrentUser('id') userId: string,
    @Query('page') page = 1,
    @Query('limit') limit = USERS_DEFAULT_PAGE_LIMIT,
  ) {
    return this.workService.listWork(userId, {
      page: Math.max(1, Number(page)),
      limit: Math.min(Number(limit), USERS_MAX_PAGE_LIMIT),
    });
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a work experience' })
  getOne(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.workService.getWork(userId, id);
  }

  @Post()
  @ApiOperation({ summary: 'Add a work experience' })
  create(@CurrentUser('id') userId: string, @Body() dto: CreateWorkDto) {
    return this.workService.createWork(userId, dto);
  }

  @Patch(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update a work experience' })
  update(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWorkDto,
  ) {
    return this.workService.updateWork(userId, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a work experience' })
  remove(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.workService.deleteWork(userId, id);
  }
}
