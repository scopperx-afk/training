import { Injectable, Inject } from '@nestjs/common';
import { PrismaService } from '../prisma';
import { LoggerService } from '../../infrastructures/logger';
import { StorageService } from '../../infrastructures/storage';

import { TokenService } from './services/token.service';
import { OtpService } from './services/otp.service';
import { PasswordService } from './services/password.service';
import { SecurityService } from './services/security.service';
import { RegistrationSessionService } from './services/registration-session.service';
import { AuthCacheService } from './services/auth-cache.service';
import { AuthEventPublisher } from './services/auth-event-publisher.service';
import { AuthQueueService } from './services/auth-queue.service';
import { AppleAuthService } from './services/apple-auth.service';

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

import { IAuthResult, IAvailabilityResult } from './interfaces/auth.interface';
import { LoginContext } from './auth.types';
import { usernameToSlug } from './auth.utils';
import {
  EmailAlreadyExistsException,
  UsernameAlreadyExistsException,
  PhoneAlreadyExistsException,
  UserNotFoundException,
} from './auth.errors';

@Injectable()
export class AuthService {
  private readonly log: ReturnType<LoggerService['child']>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
    private readonly tokens: TokenService,
    private readonly otp: OtpService,
    private readonly password: PasswordService,
    private readonly security: SecurityService,
    private readonly regSession: RegistrationSessionService,
    private readonly cache: AuthCacheService,
    private readonly publisher: AuthEventPublisher,
    private readonly queue: AuthQueueService,
    private readonly appleAuth: AppleAuthService,
    private readonly storage: StorageService,
  ) {
    this.log = logger.child('AuthService');
  }

  // ══════════════════════════════════════════════════════════════════════════
  // REGISTRATION — Multi-step
  // ══════════════════════════════════════════════════════════════════════════

  /** Step 1: Validate & save basic info — returns sessionId */
  async registerStep1(
    dto: RegisterStep1Dto,
    ip?: string,
    userAgent?: string,
  ): Promise<{ sessionId: string }> {
    this.log.info('Registration step 1', { username: dto.username });

    await Promise.all([
      this.assertEmailAvailable(dto.email),
      this.assertUsernameAvailable(dto.username),
      this.assertPhoneAvailable(dto.phone),
    ]);

    const sessionId = await this.regSession.initStep1(dto, ip, userAgent);

    // Trigger OTP send immediately after step 1
    await this.otp.sendPhoneVerificationOtp(dto.phone);

    return { sessionId };
  }

  /** Step 2: Save avatar selection */
  async registerStep2(sessionId: string, dto: RegisterStep2Dto): Promise<void> {
    await this.regSession.saveStep2(sessionId, dto);
  }

  /** Step 3: Save password */
  async registerStep3(sessionId: string, dto: RegisterStep3Dto): Promise<void> {
    await this.regSession.saveStep3(sessionId, dto);
  }

  /** Step 4: Verify OTP → create user → return tokens */
  async registerStep4(
    sessionId: string,
    dto: RegisterStep4Dto,
    ip?: string,
    userAgent?: string,
  ): Promise<IAuthResult> {
    // Get session (validates it's still on step 4)
    const session = await this.regSession.get(sessionId);

    // Verify OTP
    await this.otp.verifyOtp(session.phone!, dto.otp, 'phone_verification');

    // Confirm session
    await this.regSession.confirmOtp(sessionId);

    // Create user in DB
    const user = await this.prisma.users.create({
      data: {
        first_name: session.firstName!,
        last_name: session.lastName!,
        username: session.username!,
        email: session.email!,
        password_hash: session.passwordHash!,
        phone: session.phone!,
        gender: session.gender,
        profile_picture_url: session.avatarUrl,
        slug: usernameToSlug(session.username!),
        phone_verified_at: new Date(),
        account_status_id: 1,
        user_rank_id: 1,
        device_serial: undefined,
      },
      select: {
        id: true,
        username: true,
        email: true,
        first_name: true,
        last_name: true,
        profile_picture_url: true,
        phone_verified_at: true,
        email_verified_at: true,
      },
    });

    // Generate tokens
    const { accessToken, refreshToken, expiresIn } =
      await this.tokens.generateTokens(user.id, undefined, ip);

    // Clean up session
    await this.regSession.delete(sessionId);

    // Invalidate availability caches
    await Promise.all([
      this.cache.invalidateEmailExists(session.email!),
      this.cache.invalidateUsernameExists(session.username!),
      this.cache.invalidatePhoneExists(session.phone!),
    ]);

    // Async: publish event + enqueue welcome email
    this.publisher.userRegistered({
      userId: user.id,
      username: user.username,
      email: user.email,
      phone: session.phone!,
      ip,
    });
    this.queue.enqueueWelcomeEmail({
      userId: user.id,
      email: user.email,
      firstName: user.first_name,
    });

    this.log.audit('User registered', {
      userId: user.id,
      username: user.username,
    });

    return {
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
        profilePictureUrl: user.profile_picture_url ?? undefined,
        emailVerifiedAt: user.email_verified_at,
        phoneVerifiedAt: user.phone_verified_at,
      },
      accessToken,
      refreshToken,
      expiresIn,
    };
  }

  // ══════════════════════════════════════════════════════════════════════════
  // LOGIN
  // ══════════════════════════════════════════════════════════════════════════

  async login(dto: LoginDto, ctx: LoginContext): Promise<IAuthResult> {
    this.log.info('Login attempt', { identifier: dto.identifier });

    let user = await this.cache.getCachedUserByIdentifier(dto.identifier);

    if (!user) {
      user = await this.prisma.users.findFirst({
        where: {
          OR: [
            { email: dto.identifier },
            { username: dto.identifier },
            { phone: dto.identifier },
          ],
          deleted_at: null,
        },
        include: { account_status: true },
      });
      if (user)
        await this.cache.setCachedUserByIdentifier(dto.identifier, user);
    }

    if (!user) {
      await this.security.recordFailedAttempt('unknown', ctx.ip ?? '');
      throw new UserNotFoundException();
    }

    // Security checks
    await this.security.assertLoginAllowed(user.id, ctx.ip ?? '');

    const valid = await this.password.verify(dto.password, user.password_hash);

    if (!valid) {
      await Promise.all([
        this.security.recordFailedAttempt(user.id, ctx.ip ?? ''),
        this.security.logLoginAttempt(
          user.id,
          false,
          ctx.ip,
          dto.deviceId,
          ctx.userAgent,
        ),
        this.cache.invalidateUserByIdentifier(dto.identifier),
      ]);
      throw new UserNotFoundException(); // deliberately vague
    }

    // Success
    await Promise.all([
      this.security.clearFailedAttempts(user.id, ctx.ip ?? ''),
      this.security.logLoginAttempt(
        user.id,
        true,
        ctx.ip,
        dto.deviceId,
        ctx.userAgent,
      ),
      this.prisma.users.update({
        where: { id: user.id },
        data: { last_login_at: new Date() },
      }),
    ]);

    const { accessToken, refreshToken, expiresIn } =
      await this.tokens.generateTokens(user.id, dto.deviceId, ctx.ip);

    // Async
    this.publisher.userLoggedIn({
      userId: user.id,
      username: user.username,
      ip: ctx.ip,
      deviceId: dto.deviceId,
    });

    this.log.audit('Login successful', { userId: user.id });

    return {
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
        profilePictureUrl: user.profile_picture_url ?? undefined,
        emailVerifiedAt: user.email_verified_at,
        phoneVerifiedAt: user.phone_verified_at,
      },
      accessToken,
      refreshToken,
      expiresIn,
    };
  }

  // ══════════════════════════════════════════════════════════════════════════
  // APPLE OAUTH
  // ══════════════════════════════════════════════════════════════════════════

  async loginWithApple(
    dto: AppleAuthDto,
    ctx: LoginContext,
  ): Promise<IAuthResult> {
    const appleUser = await this.appleAuth.verifyIdentityToken(
      dto.identityToken,
    );

    // Find or create
    let user = await this.prisma.users.findFirst({
      where: { apple_id: appleUser.appleId } as any,
      include: { account_status: true },
    });

    if (!user && appleUser.email) {
      user = await this.prisma.users.findUnique({
        where: { email: appleUser.email },
        include: { account_status: true },
      });
    }

    if (!user) {
      // New user via Apple — create minimal record, they can complete profile later
      const firstName = dto.user?.name?.firstName ?? 'User';
      const lastName = dto.user?.name?.lastName ?? '';
      const baseUser = `apple_${appleUser.appleId.slice(-8)}`;

      user = await this.prisma.users.create({
        data: {
          first_name: firstName,
          last_name: lastName,
          username: baseUser,
          slug: usernameToSlug(baseUser),
          email: appleUser.email ?? `${baseUser}@apple.noreply`,
          password_hash: '',
          apple_id: appleUser.appleId,
          email_verified_at: appleUser.emailVerified ? new Date() : undefined,
          account_status_id: 1,
          user_rank_id: 1,
        } as any,
        include: { account_status: true },
      });

      this.publisher.appleLinked({
        userId: user.id,
        appleId: appleUser.appleId,
      });
    }

    const { accessToken, refreshToken, expiresIn } =
      await this.tokens.generateTokens(user.id, dto.deviceId, ctx.ip);

    this.publisher.userLoggedIn({
      userId: user.id,
      username: user.username,
      ip: ctx.ip,
    });

    this.log.audit('Apple login', { userId: user.id });

    return {
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
        profilePictureUrl: user.profile_picture_url ?? undefined,
        emailVerifiedAt: user.email_verified_at,
        phoneVerifiedAt: user.phone_verified_at,
      },
      accessToken,
      refreshToken,
      expiresIn,
    };
  }

  // ══════════════════════════════════════════════════════════════════════════
  // TOKEN
  // ══════════════════════════════════════════════════════════════════════════

  async refreshToken(
    dto: RefreshTokenDto,
  ): Promise<{ accessToken: string; refreshToken: string; expiresIn: number }> {
    const payload = await this.tokens.verifyRefreshToken(dto.refreshToken);

    await this.tokens.revokeToken(dto.refreshToken);

    const result = await this.tokens.generateTokens(
      payload.sub,
      payload.deviceId,
      payload.ip,
    );
    return result;
  }

  async logout(userId: string, dto: LogoutDto): Promise<{ message: string }> {
    if (dto.logoutAll) {
      await this.tokens.revokeAllUserTokens(userId);
    } else if (dto.refreshToken) {
      await this.tokens.revokeToken(dto.refreshToken);
    }

    await this.cache.invalidateUser(userId);
    this.publisher.userLoggedOut({ userId, logoutAll: !!dto.logoutAll });

    return { message: 'Logged out successfully' };
  }

  // ══════════════════════════════════════════════════════════════════════════
  // PASSWORD RESET (WhatsApp OTP flow)
  // ══════════════════════════════════════════════════════════════════════════

  async forgotPassword(
    dto: ForgotPasswordDto,
  ): Promise<{ message: string; expiresInSeconds: number }> {
    const user = await this.prisma.users.findFirst({
      where: { phone: dto.phone, deleted_at: null },
      select: { id: true },
    });

    if (!user) throw new UserNotFoundException();

    const result = await this.otp.sendPasswordResetOtp(dto.phone);

    this.log.info('Password reset OTP sent', { phone: dto.phone });

    return { message: 'OTP sent via WhatsApp', ...result };
  }

  async verifyPasswordResetOtp(
    phone: string,
    otpCode: string,
  ): Promise<{ resetToken: string }> {
    await this.otp.verifyOtp(phone, otpCode, 'password_reset');

    const user = await this.prisma.users.findFirst({
      where: { phone, deleted_at: null },
      select: { id: true },
    });

    if (!user) throw new UserNotFoundException();

    const resetToken = await this.password.generateResetToken(user.id);
    return { resetToken };
  }

  async resetPassword(
    dto: ResetPasswordDto,
    ip?: string,
  ): Promise<{ message: string }> {
    const userId = await this.password.resetWithToken(
      dto.resetToken,
      dto.newPassword,
    );

    await this.tokens.revokeAllUserTokens(userId);
    await this.cache.invalidateUser(userId);

    this.publisher.passwordReset({ userId, phone: '', ip });

    return { message: 'Password reset successfully' };
  }

  async changePassword(
    userId: string,
    dto: ChangePasswordDto,
    ip?: string,
  ): Promise<{ message: string }> {
    await this.password.change(userId, dto.currentPassword, dto.newPassword);

    await this.tokens.revokeAllUserTokens(userId);
    await this.cache.invalidateUser(userId);

    this.publisher.passwordChanged({ userId, ip });

    return { message: 'Password changed successfully' };
  }

  // ══════════════════════════════════════════════════════════════════════════
  // PHONE VERIFICATION
  // ══════════════════════════════════════════════════════════════════════════

  async sendPhoneVerification(
    userId: string,
    phone: string,
  ): Promise<{ expiresInSeconds: number }> {
    return this.otp.sendPhoneVerificationOtp(phone);
  }

  async verifyPhone(
    userId: string,
    dto: VerifyPhoneDto,
  ): Promise<{ message: string }> {
    await this.otp.verifyOtp(dto.phone, dto.otp, 'phone_verification');

    await this.prisma.users.update({
      where: { id: userId },
      data: { phone: dto.phone, phone_verified_at: new Date() },
    });

    await this.cache.invalidateUser(userId);
    this.publisher.phoneVerified({ userId, phone: dto.phone });

    return { message: 'Phone verified successfully' };
  }

  async resendOtp(dto: ResendOtpDto): Promise<{ expiresInSeconds: number }> {
    return this.otp.resendOtp(dto.phone, dto.purpose);
  }

  // ══════════════════════════════════════════════════════════════════════════
  // AVAILABILITY CHECKS
  // ══════════════════════════════════════════════════════════════════════════

  async checkEmail(dto: CheckEmailDto): Promise<IAvailabilityResult> {
    return this.checkEmailAvailability(dto.email);
  }

  async checkUsername(dto: CheckUsernameDto): Promise<IAvailabilityResult> {
    return this.checkUsernameAvailability(dto.username);
  }

  async checkPhone(dto: CheckPhoneDto): Promise<IAvailabilityResult> {
    return this.checkPhoneAvailability(dto.phone);
  }

  // ─── Private helpers ──────────────────────────────────────────────────────

  private async checkEmailAvailability(
    email: string,
  ): Promise<IAvailabilityResult> {
    let exists = await this.cache.getEmailExists(email);

    if (exists === null) {
      const user = await this.prisma.users.findUnique({
        where: { email },
        select: { id: true },
      });
      exists = !!user;
      await this.cache.setEmailExists(email, exists);
    }

    return {
      available: !exists,
      message: exists ? 'Email already registered' : 'Email is available',
    };
  }

  private async checkUsernameAvailability(
    username: string,
  ): Promise<IAvailabilityResult> {
    let exists = await this.cache.getUsernameExists(username);

    if (exists === null) {
      const user = await this.prisma.users.findUnique({
        where: { username },
        select: { id: true },
      });
      exists = !!user;
      await this.cache.setUsernameExists(username, exists);
    }

    return {
      available: !exists,
      message: exists ? 'Username already taken' : 'Username is available',
    };
  }

  private async checkPhoneAvailability(
    phone: string,
  ): Promise<IAvailabilityResult> {
    let exists = await this.cache.getPhoneExists(phone);

    if (exists === null) {
      const user = await this.prisma.users.findFirst({
        where: { phone },
        select: { id: true },
      });
      exists = !!user;
      await this.cache.setPhoneExists(phone, exists);
    }

    return {
      available: !exists,
      message: exists ? 'Phone already in use' : 'Phone is available',
    };
  }

  private async assertEmailAvailable(email: string): Promise<void> {
    const r = await this.checkEmailAvailability(email);
    if (!r.available) throw new EmailAlreadyExistsException();
  }

  private async assertUsernameAvailable(username: string): Promise<void> {
    const r = await this.checkUsernameAvailability(username);
    if (!r.available) throw new UsernameAlreadyExistsException();
  }

  private async assertPhoneAvailable(phone: string): Promise<void> {
    const r = await this.checkPhoneAvailability(phone);
    if (!r.available) throw new PhoneAlreadyExistsException();
  }
}
