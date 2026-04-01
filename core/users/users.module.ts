// src/users/users.module.ts
import { Module } from '@nestjs/common';
import { EventEmitterModule } from '@nestjs/event-emitter';

import { CacheModule } from '../../infrastructures/cache/cache.module';
import { EventsModule } from '../../infrastructures/events/events.module';
import { QueueModule } from '../../infrastructures/queue/queue.module';
import { LoggerModule } from '../../infrastructures/logger/logger.module';
import { MetricsModule } from '../../infrastructures/metrics/metrics.module';

import { UsersService } from './services/users.service';
import { UserCacheService } from './services/user-cache.service';
import { UserQueueService } from './services/user-queue.service';
import { UserEventPublisher } from './services/user-event-publisher.service';
import { UsersMetrics } from './users.metrics';
import { UsersHealthIndicator } from './users-health.indicator';
import { UsersMeController } from './users-me.controller';
import { UserWorkModule } from './user-work.module';
import { UserEducationModule } from './user-education.module';

/**
 * UsersModule — owns all core user identity and profile data.
 *
 * ┌─────────────────────────── Boundaries ─────────────────────────────────┐
 * │  OWNS      identity + profile fields, email, phone, avatar, bio,       │
 * │            educations, work experiences                                 │
 * │  READS     nationalities / ranks / account_status (display only)       │
 * │  EMITS     domain events via UserEventPublisher                        │
 * │  QUEUES    welcome, email-verification, phone-verification jobs        │
 * │  CACHES    user profiles (me, safe, byEmail, byUsername)               │
 * │  TRACKS    user lifecycle metrics via UsersMetrics                     │
 * │  EXPOSES   UsersHealthIndicator for app-level Terminus health check    │
 * │  NEVER     auth, JWT, passwords, sessions, snapshots, followers, posts │
 * └────────────────────────────────────────────────────────────────────────┘
 *
 * Infrastructure wiring:
 *   LoggerModule   → AppLogger (structured logging with ALS context)
 *   CacheModule    → CacheAdapter → UserCacheService
 *   QueueModule    → QueueAdapter → UserQueueService
 *   EventsModule   → EventBusAdapter → UserEventPublisher (cross-service)
 *   MetricsModule  → MetricsAdapter → UsersMetrics (@Optional)
 *   EventEmitter2  → UserEventPublisher (in-process, always available)
 *
 * All infrastructure adapters injected @Optional() — module degrades
 * gracefully when any adapter is not wired (logs warning, keeps working).
 */
@Module({
  imports: [
    LoggerModule,
    CacheModule,
    EventsModule,
    QueueModule,
    MetricsModule,
    EventEmitterModule,
    UserWorkModule,
    UserEducationModule,
  ],
  controllers: [UsersMeController],
  providers: [
    UsersService,
    UserCacheService,
    UserQueueService,
    UserEventPublisher,
    UsersMetrics,
    UsersHealthIndicator,
  ],
  exports: [
    UsersService,
    // Export health indicator so AppHealthModule can include it
    UsersHealthIndicator,
  ],
})
export class UsersModule {}
