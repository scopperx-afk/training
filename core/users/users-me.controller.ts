// src/users/controllers/users-me.controller.ts
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard'; // provided by Auth module
import { CurrentUser } from './current-user.decorator';
import { UsersService } from './services/users.service';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { UpdateEmailDto } from './dto/update-email.dto';
import { UpdatePhoneDto } from './dto/update-phone.dto';
import { UpdateProfilePictureDto } from './dto/update-profile-picture.dto';

@ApiTags('Users – Me')
@UseGuards(JwtAuthGuard)
@Controller('users')
export class UsersMeController {
  constructor(private readonly usersService: UsersService) {}

  @Get('me')
  @ApiOperation({ summary: 'Get my full profile' })
  getMe(@CurrentUser('id') userId: string) {
    return this.usersService.getMe(userId);
  }

  @Patch('me')
  @ApiOperation({ summary: 'Update my profile' })
  updateProfile(
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateProfileDto,
  ) {
    return this.usersService.updateProfile(userId, dto);
  }

  @Patch('email')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update my email (requires re-verification)' })
  updateEmail(@CurrentUser('id') userId: string, @Body() dto: UpdateEmailDto) {
    return this.usersService.updateEmail(userId, dto);
  }

  @Patch('phone')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update my phone (requires re-verification)' })
  updatePhone(@CurrentUser('id') userId: string, @Body() dto: UpdatePhoneDto) {
    return this.usersService.updatePhone(userId, dto);
  }

  @Patch('profile-picture')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update my profile picture URL' })
  updateProfilePicture(
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateProfilePictureDto,
  ) {
    return this.usersService.updateProfilePicture(userId, dto);
  }
}
