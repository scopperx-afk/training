// src/infrastructure/prisma/prisma-exception.filter.ts
import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Response } from 'express';
import { PrismaExceptionMapper } from './prisma-exception.mapper';

const PRISMA_ERRORS = [
  Prisma.PrismaClientKnownRequestError,
  Prisma.PrismaClientUnknownRequestError,
  Prisma.PrismaClientRustPanicError,
  Prisma.PrismaClientInitializationError,
  Prisma.PrismaClientValidationError,
] as const;

/**
 * PrismaExceptionFilter
 *
 * Catches raw Prisma errors that bubble up from repositories/services and
 * converts them to structured NestJS HTTP responses.
 *
 * Register globally in main.ts:
 * ```ts
 * app.useGlobalFilters(app.get(PrismaExceptionFilter));
 * ```
 *
 * Or on a module / controller level:
 * ```ts
 * @UseFilters(PrismaExceptionFilter)
 * ```
 *
 * Repositories can still call PrismaExceptionMapper.toHttpException() manually
 * when they need to enrich the error message — this filter is the safety net
 * for anything that slips through.
 */
@Catch(...PRISMA_ERRORS)
export class PrismaExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(PrismaExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const mapped = PrismaExceptionMapper.toHttpException(exception);

    const httpException =
      mapped instanceof HttpException
        ? mapped
        : new HttpException('Internal server error', HttpStatus.INTERNAL_SERVER_ERROR);

    const status  = httpException.getStatus();
    const message = httpException.message;

    // Log the original Prisma error internally (never exposed in response)
    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      this.logger.warn(
        `Prisma ${exception.code} mapped to HTTP ${status}: ${message}`,
        { code: exception.code, meta: exception.meta },
      );
    } else {
      this.logger.error(
        `Unmapped Prisma error mapped to HTTP ${status}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    const ctx  = host.switchToHttp();
    const res  = ctx.getResponse<Response>();

    res.status(status).json({
      statusCode: status,
      message,
      timestamp:  new Date().toISOString(),
    });
  }
}
