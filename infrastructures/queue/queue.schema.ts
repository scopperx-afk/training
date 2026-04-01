import { z } from 'zod';

export const backoffStrategySchema = z.enum(
  ['fixed', 'exponential', 'linear'] as const,
  { error: 'backoff.strategy must be "fixed", "exponential", or "linear"' },
);

export const jobPrioritySchema = z.union([
  z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5),
]);  // remove the errorMap entirely — union accepts no second arg in Zod v4

export const backoffConfigSchema = z.object({
  baseDelayMs: z.number().int().min(0).optional(),
  maxDelayMs:  z.number().int().min(0).optional(),
  strategy:    backoffStrategySchema.optional(),
  jitterMs:    z.number().int().min(0).optional(),
});

export const queueModuleOptionsSchema = z.object({
  // ── Core ──────────────────────────────────────────────────────────────────
  defaultMaxAttempts: z.number().int().min(1, 'defaultMaxAttempts must be ≥ 1').max(100).optional(),
  defaultBackoff:     backoffConfigSchema.optional(),
  defaultPriority:    jobPrioritySchema.optional(),
  safeWorkers:        z.boolean().optional(),
  onWorkerError:      z.function().optional(),
  hooks:              z.object({
    onJobAdded:     z.function().optional(),
    onJobStarted:   z.function().optional(),
    onJobCompleted: z.function().optional(),
    onJobFailed:    z.function().optional(),
    onJobRetried:   z.function().optional(),
    onJobCancelled: z.function().optional(),
  }).optional(),

  // ── Concurrency ───────────────────────────────────────────────────────────
  concurrency: z
    .number()
    .int()
    .min(1, 'concurrency must be at least 1')
    .max(10_000, 'concurrency must not exceed 10,000')
    .optional(),

  concurrencyPerQueue: z.record(z.string(), z.number().int().min(1)).optional(),

  // ── Backpressure ──────────────────────────────────────────────────────────
  maxQueueSize: z.number().int().min(1).optional(),

  // ── Visibility Timeout ────────────────────────────────────────────────────
  visibilityTimeoutMs: z.number().int().min(0).optional(),
  visibilitySweepIntervalMs: z.number().int().min(100).optional(),

  // ── DLQ ───────────────────────────────────────────────────────────────────
  enableDeadLetterQueue: z.boolean().optional(),
  maxDeadLetterSize:     z.number().int().min(1).optional(),

  // ── Production guard ──────────────────────────────────────────────────────
  warnInMemoryInProduction: z.boolean().optional(),
});

export type ValidatedQueueModuleOptions = z.infer<typeof queueModuleOptionsSchema>;

export function validateQueueModuleOptions(options: unknown): ValidatedQueueModuleOptions {
  const result = queueModuleOptionsSchema.safeParse(options);

  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  • ${i.path.length > 0 ? `${i.path.join('.')}: ` : ''}${i.message}`)
      .join('\n');
    throw new Error(`QueueModule — invalid configuration:\n${issues}\nReceived: ${JSON.stringify(options, null, 2)}`);
  }

  return result.data;
}
