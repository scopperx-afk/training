import {
  Module,
  MiddlewareConsumer,
  NestModule,
  RequestMethod,
} from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { TerminusModule } from '@nestjs/terminus';

// ─── Infrastructure ───────────────────────────────────────────────────────────
import { PrismaModule } from '../prisma';
import { RedisModule } from '../../infrastructures/redis';
import { CacheModule } from '../../infrastructures/cache';
import { EventsModule } from '../../infrastructures/events';
import { QueueModule } from '../../infrastructures/queue';
import { LoggerModule } from '../../infrastructures/logger';
import { StorageModule } from '../../infrastructures/storage';

// ─── Config ───────────────────────────────────────────────────────────────────
import { authConfig } from './auth.config';

// ─── Controllers ─────────────────────────────────────────────────────────────
import { AuthController } from './auth.controller';
import { AuthHealthController } from './health/auth.health';

// ─── Strategies ───────────────────────────────────────────────────────────────
import {
  JwtStrategy,
  LocalStrategy,
  RefreshStrategy,
  JwtOptionalStrategy,
  AppleStrategy,
} from './strategies/index';

// ─── Guards ───────────────────────────────────────────────────────────────────
import {
  JwtAuthGuard,
  LocalAuthGuard,
  RefreshAuthGuard,
  OptionalJwtGuard,
  RolesGuard,
  PermissionsGuard,
  WsJwtGuard,
} from './guards/index';

// ─── Services ─────────────────────────────────────────────────────────────────
import { AuthService } from './auth.service';
import { TokenService } from './services/token.service';
import { OtpService } from './services/otp.service';
import { PasswordService } from './services/password.service';
import { SecurityService } from './services/security.service';
import { SessionService } from './services/session.service';
import { RegistrationSessionService } from './services/registration-session.service';
import { AuthCacheService } from './services/auth-cache.service';
import { AuthEventPublisher } from './services/auth-event-publisher.service';
import { AuthQueueService } from './services/auth-queue.service';
import { AppleAuthService } from './services/apple-auth.service';
import { TwilioService } from './services/twilio.service';
import { AuthMetrics } from './services/auth.metrics';

// ─── Health ───────────────────────────────────────────────────────────────────
import { AuthHealthIndicator } from './health/auth-health.indicator';

// ─── Middleware ───────────────────────────────────────────────────────────────
import { AuthMiddleware } from './middleware/auth.middleware';
import { SessionMiddleware } from './middleware/session.middleware';

// ─── Provider arrays ─────────────────────────────────────────────────────────

const STRATEGIES = [
  JwtStrategy,
  LocalStrategy,
  RefreshStrategy,
  JwtOptionalStrategy,
  AppleStrategy,
];

const GUARDS = [
  JwtAuthGuard,
  LocalAuthGuard,
  RefreshAuthGuard,
  OptionalJwtGuard,
  RolesGuard,
  PermissionsGuard,
  WsJwtGuard,
];

const SERVICES = [
  AuthService,
  TokenService,
  OtpService,
  PasswordService,
  SecurityService,
  SessionService,
  RegistrationSessionService,
  AuthCacheService,
  AuthEventPublisher,
  AuthQueueService,
  AppleAuthService,
  TwilioService,
  AuthMetrics,
];

@Module({
  imports: [
    ConfigModule.forFeature(authConfig),

    PrismaModule,
    RedisModule,
    CacheModule,
    EventsModule,
    QueueModule,
    LoggerModule,
    StorageModule,
    TerminusModule,

    PassportModule.register({ defaultStrategy: 'jwt' }),

    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (cfg: ConfigService) => ({
        secret: cfg.get<string>('auth.jwtSecret')!,
        signOptions: {
          expiresIn: cfg.get<number>('auth.accessTokenExpirySeconds', 900),
          issuer: cfg.get<string>('auth.jwtIssuer'),
          audience: cfg.get<string>('auth.jwtAudience'),
        },
      }),
    }),
  ],

  controllers: [AuthController, AuthHealthController],

  providers: [...STRATEGIES, ...GUARDS, ...SERVICES, AuthHealthIndicator],

  exports: [
    // Services used by other modules
    AuthService,
    TokenService,
    SessionService,
    JwtModule,

    // Guards re-exported so consuming modules don't need to import AuthModule just for guards
    JwtAuthGuard,
    OptionalJwtGuard,
    RolesGuard,
    PermissionsGuard,
    WsJwtGuard,
  ],
})
export class AuthModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(AuthMiddleware)
      .forRoutes({ path: 'api/v1/auth/*', method: RequestMethod.ALL });

    consumer
      .apply(SessionMiddleware)
      .forRoutes({ path: '*', method: RequestMethod.ALL });
  }
}
