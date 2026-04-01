/** BullMQ queue name for async L2 writes. */
export const CACHE_WRITE_QUEUE = 'cache-write' as const;

/** Job type inside the cache-write queue. */
export const CACHE_WRITE_JOB = 'write' as const;
