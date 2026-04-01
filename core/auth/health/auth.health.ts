import { Controller, Get } from '@nestjs/common';
import { HealthCheck, HealthCheckService } from '@nestjs/terminus';
import { ApiTags, ApiOperation }           from '@nestjs/swagger';
import { AuthHealthIndicator }             from './auth-health.indicator';
import { Public }                          from '../decorators/public.decorator';

@ApiTags('Health')
@Controller('api/v1/auth/health')
export class AuthHealthController {
  constructor(
    private readonly health:    HealthCheckService,
    private readonly indicator: AuthHealthIndicator,
  ) {}

  @Public()
  @Get()
  @HealthCheck()
  @ApiOperation({ summary: 'Auth module health check' })
  check() {
    return this.health.check([
      () => this.indicator.isHealthy('auth'),
    ]);
  }
}
