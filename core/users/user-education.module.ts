// src/users/education/user-education.module.ts
import { Module } from '@nestjs/common';
import { LoggerModule } from '../../infrastructures/logger/logger.module';
import { UserEducationService } from './services/user-education.service';
import { UsersEducationsController } from './users-educations.controller';
import { UserEventPublisher } from './services/user-event-publisher.service';
import { EventEmitterModule } from '@nestjs/event-emitter';
/**
 * UserEducationModule — sub-domain module for education record management.
 *
 * LoggerModule imported explicitly for AppLogger injection.
 * UserEventPublisher provided here so UserEducationService can inject it.
 */
@Module({
  imports: [LoggerModule, EventEmitterModule],
  controllers: [UsersEducationsController],
  providers: [UserEducationService, UserEventPublisher],
  exports: [UserEducationService],
})
export class UserEducationModule {}
