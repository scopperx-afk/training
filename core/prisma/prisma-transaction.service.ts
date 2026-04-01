// src/infrastructure/prisma/prisma-transaction.service.ts
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from './prisma.service';

// ─── 
// Types ────────────────────────────────────────────────────────────────────

export type TxClient = Prisma.TransactionClient;

export interface TransactionOptions {
  /** Maximum time Prisma waits to acquire a connection slot (ms, default 5 000) */
  maxWait?: number;
  /** Maximum allowed time for the entire transaction to complete (ms, default 10 000) */
  timeout?: number;
  isolationLevel?: Prisma.TransactionIsolationLevel;
}

// ─── Service ──────────────────────────────────────────────────────────────────

/**
 * PrismaTransactionService
 *
 * Provides a safe, explicit callback-based transaction API.
 * This replaces the previous @Transaction() decorator which mutated
 * `this.prisma` on the shared service instance — a race condition under load.
 *
 * ## Usage in domain services
 *
 * ```ts
 * constructor(private readonly tx: PrismaTransactionService) {}
 *
 * async transferFunds(from: string, to: string, amount: Decimal) {
 *   return this.tx.run(async (prisma) => {
 *     await prisma.account.update({ where: { id: from }, data: { balance: { decrement: amount } } });
 *     await prisma.account.update({ where: { id: to },   data: { balance: { increment: amount } } });
 *   });
 * }
 * ```
 *
 * ## Nested calls
 *
 * Pass the `tx` client down explicitly when you need to compose multiple
 * repository methods inside a single transaction:
 *
 * ```ts
 * return this.tx.run(async (tx) => {
 *   await this.userRepo.create(userData, tx);
 *   await this.profileRepo.create(profileData, tx);
 * });
 * ```
 *
 * Repositories should accept an optional `TxClient | PrismaService` parameter
 * and default to the injected `PrismaService` when not provided.
 */
@Injectable()
export class PrismaTransactionService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Run `fn` inside an interactive Prisma transaction.
   * The resolved value of `fn` is returned.
   */
  async run<T>(
    fn: (tx: TxClient) => Promise<T>,
    opts?: TransactionOptions,
  ): Promise<T> {
    return this.prisma.$transaction(fn, {
      maxWait:        opts?.maxWait        ?? 5_000,
      timeout:        opts?.timeout        ?? 10_000,
      isolationLevel: opts?.isolationLevel,
    });
  }

  /**
   * Run a list of Prisma operations (returned by the fluent API) as a
   * single atomic batch transaction.
   *
   * Use this only when you already have the Prisma operation objects and
   * do not need access to intermediate results.
   *
   * @example
   * ```ts
   * await this.tx.batch([
   *   prisma.user.update({ where: { id }, data }),
   *   prisma.auditLog.create({ data: { ... } }),
   * ]);
   * ```
   */
  async batch<T extends Prisma.PrismaPromise<unknown>[]>(
    operations: [...T],
  ): Promise<{ [K in keyof T]: Awaited<T[K]> }> {
    return this.prisma.$transaction(operations) as Promise<
      { [K in keyof T]: Awaited<T[K]> }
    >;
  }

  /**
   * Serializable isolation — suitable for financial / inventory operations.
   */
  async runSerializable<T>(fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return this.run(fn, {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      timeout:        15_000,
    });
  }

  /**
   * Read-committed isolation — the default for most operations.
   */
  async runReadCommitted<T>(fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return this.run(fn, {
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
    });
  }
}
