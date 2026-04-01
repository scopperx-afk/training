// src/infrastructure/prisma/index.ts
export { PrismaModule }              from './prisma.module';
export { PrismaService }             from './prisma.service';
export { PrismaTransactionService }  from './prisma-transaction.service';
export { PrismaExceptionMapper }     from './prisma-exception.mapper';
export { PrismaExceptionFilter }     from './prisma-exception.filter';
export { prismaConfig }              from './prisma.config';
export { DB_DEFAULTS }               from './prisma.constants';

// Types
export type { PrismaHealthResult, PrismaHealthStatus, PoolSnapshot, SlowQueryRecord } from './prisma.service';
export type { TxClient, TransactionOptions } from './prisma-transaction.service';
export type { PrismaConfig }         from './prisma.config';
export type { MappedPrismaError }    from './prisma-exception.mapper';
