// src/users/work/user-work.module.ts
import { Module } from '@nestjs/common';
import { LoggerModule } from '../../infrastructures/logger/logger.module';
import { UserWorkService } from './services/user-work.service';
import { UsersWorkController } from './users-work.controller';
import { UserEventPublisher } from './services/user-event-publisher.service';
import { EventEmitterModule } from '@nestjs/event-emitter';

/**
 * UserWorkModule — sub-domain module for work experience management.
 *
 * UserEventPublisher is imported from the parent UsersModule context via
 * the providers list here. Since UsersModule imports both this module and
 * registers UserEventPublisher as a provider, it will be available via DI.
 *
 * LoggerModule imported explicitly for AppLogger injection.
 */
@Module({
  imports: [LoggerModule, EventEmitterModule.forRoot()],
  controllers: [UsersWorkController],
  providers: [UserWorkService, UserEventPublisher],
  exports: [UserWorkService],
})
export class UserWorkModule {}
