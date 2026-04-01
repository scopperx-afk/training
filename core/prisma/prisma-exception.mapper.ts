// src/infrastructure/prisma/prisma-exception.mapper.ts
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
  RequestTimeoutException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

// ─── Mapped error ─────────────────────────────────────────────────────────────

export interface MappedPrismaError {
  /**
   * The original Prisma error code, if available (e.g. "P2002").
   * Useful for downstream logging without leaking DB internals.
   */
  prismaCode: string | undefined;
  httpException: Error;
}

// ─── Mapper ───────────────────────────────────────────────────────────────────

export class PrismaExceptionMapper {
  /**
   * Converts a raw Prisma error into the appropriate NestJS HTTP exception.
   * Call this in a catch block inside repositories / use-cases — never let
   * Prisma errors propagate raw to the controller layer.
   *
   * @example
   * ```ts
   * catch (err: unknown) {
   *   throw PrismaExceptionMapper.toHttpException(err);
   * }
   * ```
   */
  static toHttpException(err: unknown): Error {
    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      return PrismaExceptionMapper.mapKnownRequest(err);
    }

    if (err instanceof Prisma.PrismaClientUnknownRequestError) {
      return new InternalServerErrorException('An unexpected database error occurred');
    }

    if (err instanceof Prisma.PrismaClientRustPanicError) {
      return new InternalServerErrorException('A critical database engine error occurred');
    }

    if (err instanceof Prisma.PrismaClientInitializationError) {
      return new InternalServerErrorException('Database connection could not be established');
    }

    if (err instanceof Prisma.PrismaClientValidationError) {
      return new BadRequestException('Invalid query parameters provided');
    }

    // Pass through already-mapped HTTP exceptions
    if (err instanceof Error && 'getStatus' in err) {
      return err;
    }

    return new InternalServerErrorException('An unexpected error occurred');
  }

  // ── Private mapping table ────────────────────────────────────────────────

  private static mapKnownRequest(
    err: Prisma.PrismaClientKnownRequestError,
  ): Error {
    const code = err.code;

    switch (code) {
      // Unique constraint failed
      case 'P2002': {
        const fields = PrismaExceptionMapper.extractFields(err.meta);
        return new ConflictException(
          fields
            ? `A record with this ${fields} already exists`
            : 'A record with these values already exists',
        );
      }

      // Foreign key constraint failed
      case 'P2003': {
        const field = PrismaExceptionMapper.extractField(err.meta);
        return new BadRequestException(
          field
            ? `Referenced record for "${field}" does not exist`
            : 'A referenced record does not exist',
        );
      }

      // Record not found (findUniqueOrThrow / updateOrThrow)
      case 'P2001':
      case 'P2018':
      case 'P2025':
        return new NotFoundException(
          err.meta?.['cause']
            ? String(err.meta['cause'])
            : 'The requested record was not found',
        );

      // Required relation not found
      case 'P2015':
        return new NotFoundException('A required related record was not found');

      // Null constraint violated
      case 'P2011':
        return new BadRequestException(
          `A required field is missing: ${err.meta?.['constraint'] ?? 'unknown'}`,
        );

      // Value too long for column
      case 'P2000':
        return new BadRequestException(
          `The value provided is too long for the field: ${err.meta?.['column_name'] ?? 'unknown'}`,
        );

      // Invalid value for column type
      case 'P2006':
      case 'P2007':
        return new BadRequestException('An invalid value was provided for a database field');

      // Query engine timeout
      case 'P2024':
        return new RequestTimeoutException('The database query timed out');

      // Write conflict (transaction)
      case 'P2034':
        return new ConflictException(
          'A write conflict occurred — please retry the operation',
        );

      // Record required but null
      case 'P2012':
        return new BadRequestException(
          `Missing required value: ${err.meta?.['path'] ?? 'unknown'}`,
        );

      // Transaction API error
      case 'P2028':
        return new InternalServerErrorException('A transaction error occurred');

      // Read-only database
      case 'P1008':
        return new ForbiddenException('The database is read-only');

      // Migration / schema mismatch
      case 'P4000':
      case 'P4001':
      case 'P4002':
        return new InternalServerErrorException('A database schema error occurred');

      default:
        return new InternalServerErrorException(
          `An unexpected database error occurred (code: ${code})`,
        );
    }
  }

  // ── Meta extractors ───────────────────────────────────────────────────────

  private static extractFields(meta: Record<string, unknown> | undefined): string | undefined {
    if (!meta) return undefined;
    const target = meta['target'];
    if (Array.isArray(target)) return (target as string[]).join(', ');
    if (typeof target === 'string') return target;
    return undefined;
  }

  private static extractField(meta: Record<string, unknown> | undefined): string | undefined {
    if (!meta) return undefined;
    const field = meta['field_name'] ?? meta['column'];
    return typeof field === 'string' ? field : undefined;
  }
}
