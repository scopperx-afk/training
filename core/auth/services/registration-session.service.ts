import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../infrastructures/logger';
import { AuthCacheService } from './auth-cache.service';
import { REGISTRATION_STEPS, RegistrationStep } from '../auth.constants';
import { IRegistrationSession } from '../interfaces/auth.interface';
import { RegisterStep1Dto } from '../dto/register/step1-basic-info.dto';
import {
  RegisterStep2Dto,
  RegisterStep3Dto,
} from '../dto/register/steps2-4.dto';
import {
  RegistrationSessionExpiredException,
  InvalidRegistrationStepException,
} from '../auth.errors';
import { generateSecureToken, hashPassword } from '../auth.utils';
import { gender_enum } from '@prisma/client';

@Injectable()
export class RegistrationSessionService {
  private readonly log: ReturnType<LoggerService['child']>;

  constructor(
    private readonly cacheService: AuthCacheService,
    private readonly logger: LoggerService,
  ) {
    this.log = logger.child('RegistrationSessionService');
  }

  // ─── Step 1 — Basic Info ──────────────────────────────────────────────────

  async initStep1(
    dto: RegisterStep1Dto,
    ip?: string,
    userAgent?: string,
  ): Promise<string> {
    const sessionId = generateSecureToken(16);
    const now = new Date().toISOString();

    const session: IRegistrationSession = {
      sessionId,
      currentStep: REGISTRATION_STEPS.AVATAR, // next step after saving
      firstName: dto.firstName,
      lastName: dto.lastName,
      username: dto.username,
      email: dto.email,
      phone: dto.phone,
      gender: dto.gender,
      country: dto.country,
      ip,
      userAgent,
      createdAt: now,
      updatedAt: now,
    };

    await this.cacheService.setRegistrationSession(session);
    this.log.debug('Registration session created', { sessionId });

    return sessionId;
  }

  // ─── Step 2 — Avatar ──────────────────────────────────────────────────────

  async saveStep2(sessionId: string, dto: RegisterStep2Dto): Promise<void> {
    const session = await this.getAndValidateStep(
      sessionId,
      REGISTRATION_STEPS.AVATAR,
    );

    session.avatarUrl = dto.avatarUrl;
    session.currentStep = REGISTRATION_STEPS.PASSWORD;
    session.updatedAt = new Date().toISOString();

    await this.cacheService.setRegistrationSession(session);
    this.log.debug('Registration step 2 saved', { sessionId });
  }

  // ─── Step 3 — Password ────────────────────────────────────────────────────

  async saveStep3(sessionId: string, dto: RegisterStep3Dto): Promise<void> {
    const session = await this.getAndValidateStep(
      sessionId,
      REGISTRATION_STEPS.PASSWORD,
    );

    session.passwordHash = await hashPassword(dto.password);
    session.currentStep = REGISTRATION_STEPS.VERIFY_OTP;
    session.updatedAt = new Date().toISOString();

    await this.cacheService.setRegistrationSession(session);
    this.log.debug('Registration step 3 saved', { sessionId });
  }

  // ─── Step 4 — Confirm OTP (mark phone verified) ───────────────────────────

  async confirmOtp(sessionId: string): Promise<IRegistrationSession> {
    const session = await this.getAndValidateStep(
      sessionId,
      REGISTRATION_STEPS.VERIFY_OTP,
    );

    session.phoneVerified = true;
    session.completedAt = new Date().toISOString();
    session.updatedAt = session.completedAt;

    await this.cacheService.setRegistrationSession(session);
    this.log.debug('Registration OTP confirmed', { sessionId });

    return session;
  }

  // ─── Get Session ─────────────────────────────────────────────────────────

  async get(sessionId: string): Promise<IRegistrationSession> {
    const session = await this.cacheService.getRegistrationSession(sessionId);
    if (!session) throw new RegistrationSessionExpiredException();
    return session;
  }

  async delete(sessionId: string): Promise<void> {
    await this.cacheService.deleteRegistrationSession(sessionId);
  }

  // ─── Phone accessor (needed by auth.service to send OTP) ─────────────────

  async getPhone(sessionId: string): Promise<string> {
    const session = await this.get(sessionId);
    return session.phone!;
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────

  private async getAndValidateStep(
    sessionId: string,
    expectedStep: RegistrationStep,
  ): Promise<IRegistrationSession> {
    const session = await this.get(sessionId);

    if (session.currentStep !== expectedStep) {
      throw new InvalidRegistrationStepException(
        expectedStep,
        session.currentStep,
      );
    }

    return session;
  }
}
