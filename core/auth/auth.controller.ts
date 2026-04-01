import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  HttpCode,
  HttpStatus,
  Ip,
  Headers,
  UseGuards,
  Req,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiParam,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { AuthService } from './auth.service';
import { TokenService } from './services/token.service';
import { JwtAuthGuard } from './guards/index';
import { Public, CurrentUserId, AuditLog } from './decorators/index';

import { RegisterStep1Dto } from './dto/register/step1-basic-info.dto';
import {
  RegisterStep2Dto,
  RegisterStep3Dto,
  RegisterStep4Dto,
} from './dto/register/steps2-4.dto';
import {
  LoginDto,
  LogoutDto,
  RefreshTokenDto,
  ForgotPasswordDto,
  ResetPasswordDto,
  ChangePasswordDto,
  AppleAuthDto,
  VerifyPhoneDto,
  ResendOtpDto,
  CheckEmailDto,
  CheckUsernameDto,
  CheckPhoneDto,
} from './dto/index';

@ApiTags('Auth')
@UseGuards(JwtAuthGuard)
@Controller('api/v1/auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly tokenService: TokenService,
  ) {}

  // ══════════════════════════════════════════════════════════════════════════
  // REGISTRATION
  // ══════════════════════════════════════════════════════════════════════════

  @Public()
  @Post('register/step-1')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Step 1 — Basic info + trigger OTP' })
  @ApiResponse({
    status: 200,
    description: 'Session created, OTP sent via WhatsApp',
  })
  async registerStep1(
    @Body() dto: RegisterStep1Dto,
    @Ip() ip: string,
    @Headers('user-agent') userAgent: string,
  ) {
    return this.authService.registerStep1(dto, ip, userAgent);
  }

  @Public()
  @Post('register/step-2')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Step 2 — Avatar selection' })
  async registerStep2(@Body() body: { sessionId: string } & RegisterStep2Dto) {
    const { sessionId, ...dto } = body;
    await this.authService.registerStep2(sessionId, dto);
    return { message: 'Avatar saved' };
  }

  @Public()
  @Post('register/step-3')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Step 3 — Set password' })
  async registerStep3(@Body() body: { sessionId: string } & RegisterStep3Dto) {
    const { sessionId, ...dto } = body;
    await this.authService.registerStep3(sessionId, dto);
    return { message: 'Password saved' };
  }

  @Public()
  @Post('register/step-4')
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @AuditLog('user.registered')
  @ApiOperation({ summary: 'Step 4 — Verify OTP → create account' })
  @ApiResponse({ status: 201, description: 'Account created, tokens returned' })
  async registerStep4(
    @Body() body: { sessionId: string } & RegisterStep4Dto,
    @Ip() ip: string,
    @Headers('user-agent') userAgent: string,
  ) {
    const { sessionId, ...dto } = body;
    return this.authService.registerStep4(sessionId, dto, ip, userAgent);
  }

  // ══════════════════════════════════════════════════════════════════════════
  // AVAILABILITY CHECKS
  // ══════════════════════════════════════════════════════════════════════════

  @Public()
  @Post('check/email')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'Check email availability' })
  checkEmail(@Body() dto: CheckEmailDto) {
    return this.authService.checkEmail(dto);
  }

  @Public()
  @Post('check/username')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'Check username availability' })
  checkUsername(@Body() dto: CheckUsernameDto) {
    return this.authService.checkUsername(dto);
  }

  @Public()
  @Post('check/phone')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Check phone availability' })
  checkPhone(@Body() dto: CheckPhoneDto) {
    return this.authService.checkPhone(dto);
  }

  // ══════════════════════════════════════════════════════════════════════════
  // LOGIN
  // ══════════════════════════════════════════════════════════════════════════

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @AuditLog('user.login')
  @ApiOperation({ summary: 'Login with email/username/phone + password' })
  login(
    @Body() dto: LoginDto,
    @Ip() ip: string,
    @Headers('user-agent') userAgent: string,
  ) {
    return this.authService.login(dto, {
      ip,
      userAgent,
      deviceId: dto.deviceId,
    });
  }

  @Public()
  @Post('social/apple')
  @HttpCode(HttpStatus.OK)
  @AuditLog('user.apple_login')
  @ApiOperation({ summary: 'Sign in with Apple' })
  loginWithApple(
    @Body() dto: AppleAuthDto,
    @Ip() ip: string,
    @Headers('user-agent') userAgent: string,
  ) {
    return this.authService.loginWithApple(dto, { ip, userAgent });
  }

  // ══════════════════════════════════════════════════════════════════════════
  // TOKEN
  // ══════════════════════════════════════════════════════════════════════════

  @Public()
  @Post('token/refresh')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Refresh access token' })
  refreshToken(@Body() dto: RefreshTokenDto) {
    return this.authService.refreshToken(dto);
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('access-token')
  @AuditLog('user.logout')
  @ApiOperation({ summary: 'Logout — revoke token(s)' })
  logout(@CurrentUserId() userId: string, @Body() dto: LogoutDto) {
    return this.authService.logout(userId, dto);
  }

  // ══════════════════════════════════════════════════════════════════════════
  // PASSWORD
  // ══════════════════════════════════════════════════════════════════════════

  @Public()
  @Post('password/forgot')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 300_000 } }) // 5 per 5 min
  @ApiOperation({ summary: 'Forgot password — send OTP via WhatsApp' })
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto);
  }

  @Public()
  @Post('password/verify-otp')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Verify password reset OTP — returns reset token' })
  verifyPasswordResetOtp(@Body() body: { phone: string; otp: string }) {
    return this.authService.verifyPasswordResetOtp(body.phone, body.otp);
  }

  @Public()
  @Post('password/reset')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @AuditLog('user.password_reset')
  @ApiOperation({ summary: 'Reset password with token from OTP verification' })
  resetPassword(@Body() dto: ResetPasswordDto, @Ip() ip: string) {
    return this.authService.resetPassword(dto, ip);
  }

  @Post('password/change')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('access-token')
  @AuditLog('user.password_changed')
  @ApiOperation({ summary: 'Change password (authenticated)' })
  changePassword(
    @CurrentUserId() userId: string,
    @Body() dto: ChangePasswordDto,
    @Ip() ip: string,
  ) {
    return this.authService.changePassword(userId, dto, ip);
  }

  // ══════════════════════════════════════════════════════════════════════════
  // PHONE VERIFICATION
  // ══════════════════════════════════════════════════════════════════════════

  @Post('phone/send-otp')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('access-token')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Send phone verification OTP' })
  sendPhoneVerification(
    @CurrentUserId() userId: string,
    @Body() body: { phone: string },
  ) {
    return this.authService.sendPhoneVerification(userId, body.phone);
  }

  @Post('phone/verify')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('access-token')
  @AuditLog('user.phone_verified')
  @ApiOperation({ summary: 'Verify phone with OTP' })
  verifyPhone(@CurrentUserId() userId: string, @Body() dto: VerifyPhoneDto) {
    return this.authService.verifyPhone(userId, dto);
  }

  @Public()
  @Post('otp/resend')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @ApiOperation({ summary: 'Resend OTP' })
  resendOtp(@Body() dto: ResendOtpDto) {
    return this.authService.resendOtp(dto);
  }

  // ══════════════════════════════════════════════════════════════════════════
  // EMAIL VERIFICATION
  // ══════════════════════════════════════════════════════════════════════════

  @Public()
  @Get('email/verify/:token')
  @HttpCode(HttpStatus.OK)
  @ApiParam({
    name: 'token',
    description: 'Email verification token from email link',
  })
  @ApiOperation({ summary: 'Verify email address' })
  verifyEmail(@Param('token') token: string) {
    return this.tokenService.verifyEmailToken(token);
  }

  // ══════════════════════════════════════════════════════════════════════════
  // HEALTH
  // ══════════════════════════════════════════════════════════════════════════

  @Public()
  @Get('health')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Auth service health check' })
  health() {
    return {
      status: 'ok',
      service: 'auth',
      timestamp: new Date().toISOString(),
    };
  }
}
