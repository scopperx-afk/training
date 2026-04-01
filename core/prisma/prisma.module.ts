import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { prismaConfig }             from './prisma.config';
import { PrismaService }            from './prisma.service';
import { PrismaTransactionService } from './prisma-transaction.service';
import { PrismaHealthController }   from './prisma-health.controller';
import { PrismaExceptionFilter }    from './prisma-exception.filter';

/**
 * PrismaModule — global infrastructure module.
 *
 * Exports PrismaService, PrismaTransactionService, and PrismaExceptionFilter.
 *
 * Register the filter globally in main.ts:
 * ```ts
 * app.useGlobalFilters(app.get(PrismaExceptionFilter));
 * ```
 */
@Global()
@Module({
  imports: [ConfigModule.forFeature(prismaConfig)],
  providers: [
    PrismaService,
    PrismaTransactionService,
    PrismaExceptionFilter,
  ],
  controllers: [PrismaHealthController],
  exports: [
    PrismaService,
    PrismaTransactionService,
    PrismaExceptionFilter,
  ],
})
export class PrismaModule {}
